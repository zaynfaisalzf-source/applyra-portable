/**
 * JazzCash gateway router — mounted at /api/jazzcash (see src/routes/api.ts).
 *
 * This is the GATEWAY-facing surface, distinct from the student-facing
 * /api/payments/jazzcash/* routes (start / verify-return / cancel,
 * owned by the routes worker in src/routes/payments.ts):
 *
 *   POST /api/jazzcash/callback
 *     JazzCash posts the transaction result here (pp_ReturnURL target)
 *     and/or the student's browser is returned here. The handler
 *     verifies the callback against the stored payment AND runs the
 *     server-to-server inquiry before unlocking anything. A redirect
 *     alone never unlocks: without a confirming inquiry the payment
 *     stays Pending/Failed.
 *   GET  /api/jazzcash/checkout-form?txnRef=...
 *     Serves the signed auto-submit form that POSTs the student to the
 *     JazzCash hosted page. This is what buildCheckoutRedirect() points
 *     the student-facing start flow at (the hosted form needs a POST,
 *     so a plain redirect to the gateway URL cannot carry the payment).
 *   GET  /api/jazzcash/status/:txnRef
 *     Authenticated student lookup of their own payment by txn ref.
 *     Never returns secrets, hashes or passwords.
 *
 * Initiate lives in the student-facing flow: POST
 * /api/payments/jazzcash/start (paymentId-based, idempotent retry
 * reusing the same payment row + txnRef). There is deliberately no
 * second initiate endpoint here.
 */
import express, { Router, type Request, type Response } from "express";
import { z } from "zod";
import { settings } from "../config/settings";
import { ApiError, asyncHandler, extractToken } from "../errors";
import { sessionStillValid } from "../auth";
import { getStore } from "../store";
import type { Store, Student } from "../store/types";
import {
  buildCheckoutFields,
  jazzcashConfigFromSettings,
  TXN_REF_PATTERN,
  type InquiryVerifier,
  type JazzcashCallbackPayload,
  type JazzcashConfig,
} from "./jazzcash";
import { findPaymentByTxnRef, handleGatewayCallback, publicPaymentView } from "./service";

export interface JazzcashGatewayRouterDeps {
  config: JazzcashConfig;
  store: Store;
  inquiryVerifier?: InquiryVerifier;
}

const callbackBodySchema = z.object({
  pp_TxnRefNo: z.string().min(1).max(100),
  pp_Amount: z.string().regex(/^\d+$/),
  pp_TxnCurrency: z.string().min(1).max(10),
  pp_ResponseCode: z.string().min(1).max(10),
  pp_ResponseMessage: z.string().max(500).optional(),
  pp_SecureHash: z.string().max(200).optional(),
  pp_TxnType: z.string().max(50).optional(),
  pp_TxnDateTime: z.string().max(30).optional(),
  pp_BillReference: z.string().max(100).optional(),
  pp_Description: z.string().max(500).optional(),
  pp_Language: z.string().max(10).optional(),
  pp_MerchantID: z.string().max(100).optional(),
});

/** Flatten query + body into a string map (first value wins for repeats). */
function flattenParams(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const take = (obj: unknown): void => {
    if (!obj || typeof obj !== "object") return;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof v === "string" && out[k] === undefined) out[k] = v;
      else if (Array.isArray(v) && typeof v[0] === "string" && out[k] === undefined) out[k] = v[0];
    }
  };
  take(req.query);
  take(req.body);
  return out;
}

/**
 * Resolve a session token to a student using THIS router's store (not
 * the global singleton), mirroring errors.authenticate: 401 when the
 * token is missing/expired. Blocked accounts may still READ (status
 * lookup is a read), so this does not check account status.
 */
async function authenticateStudent(store: Store, req: Request): Promise<Student> {
  const token = extractToken(req);
  if (!token) throw new ApiError(401, "unauthorized", "Missing session token");
  const student = await store.getStudentBySessionToken(token);
  if (!student || !sessionStillValid(student, token)) {
    throw new ApiError(401, "unauthorized", "Invalid or expired session");
  }
  return student;
}

function statusPageHtml(title: string, lines: string[]): string {
  const items = lines.map((l) => `<p>${l}</p>`).join("\n");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>${title}</title></head><body><h1>${title}</h1>${items}</body></html>`;
}

export function createJazzcashGatewayRouter(deps: JazzcashGatewayRouterDeps): Router {
  const router = Router();

  // Self-contained body parsing so the router works mounted anywhere.
  // (The main app already parses these globally; body-parser skips
  // re-parsing when req.body is set.)
  router.use(express.json({ limit: "100kb" }));
  router.use(express.urlencoded({ extended: false, limit: "100kb" }));

  // -- Gateway callback / return -------------------------------------------
  router.post(
    "/callback",
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = callbackBodySchema.safeParse(flattenParams(req));
      if (!parsed.success) {
        throw new ApiError(400, "invalid_callback", "Callback is missing required JazzCash fields.", parsed.error.flatten().fieldErrors);
      }
      const payload = parsed.data as unknown as JazzcashCallbackPayload;
      const result = await handleGatewayCallback(
        { config: deps.config, store: deps.store, inquiryVerifier: deps.inquiryVerifier },
        payload,
      );
      switch (result.outcome) {
        case "verified":
          res.status(200).json({ ok: true, status: "Verified", txnRef: result.payment.txnRef });
          return;
        case "already_verified":
          res.status(200).json({ ok: true, status: "Verified", txnRef: result.payment.txnRef, alreadyVerified: true });
          return;
        case "already_closed":
          res.status(200).json({ ok: false, status: result.payment.status, txnRef: result.payment.txnRef, message: "Payment is already closed." });
          return;
        case "failed":
          // 200 (not 4xx): the gateway delivered a well-formed result;
          // the payment itself failed verification. The application
          // stays locked.
          res.status(200).json({ ok: false, status: "Failed", txnRef: result.payment.txnRef, reason: result.reason });
          return;
        case "pending_verification":
          res.status(200).json({
            ok: false,
            status: result.payment.status,
            txnRef: result.payment.txnRef,
            reason: result.reason,
            message: "Callback received but server-side verification is not available yet — payment stays pending for manual review.",
          });
          return;
        case "unknown_txn_ref":
          throw new ApiError(404, "unknown_txn_ref", "No payment matches this transaction reference.");
      }
    }),
  );

  // -- Signed auto-submit checkout form ------------------------------------
  router.get(
    "/checkout-form",
    asyncHandler(async (req: Request, res: Response) => {
      const txnRef = typeof req.query.txnRef === "string" ? req.query.txnRef : "";
      if (!txnRef) throw new ApiError(400, "invalid_request", "txnRef query parameter is required.");
      const payment = await findPaymentByTxnRef(deps.store, txnRef);
      if (!payment) throw new ApiError(404, "not_found", "Payment not found.");
      if (payment.status === "Verified") {
        res.status(200).type("html").send(statusPageHtml("Already paid", ["This payment has already been verified."]));
        return;
      }
      if (payment.status === "Cancelled" || payment.status === "Refunded") {
        res.status(200).type("html").send(statusPageHtml("Payment closed", [`This payment is ${payment.status}.`]));
        return;
      }
      if (payment.status !== "Pending" && payment.status !== "Payment required") {
        throw new ApiError(409, "payment_not_payable", `Payment cannot be paid while it is ${payment.status}.`);
      }
      const amountPkr = payment.amountPkr ?? deps.config.feePkr;
      let form;
      try {
        form = buildCheckoutFields(deps.config, { txnRef: payment.txnRef as string, amountPkr });
      } catch (err) {
        throw new ApiError(503, "jazzcash_not_configured", (err as Error).message);
      }
      const fields = Object.entries(form)
        .map(([k, v]) => `    <input type="hidden" name="${k}" value="${String(v).replace(/"/g, "&quot;")}" />`)
        .join("\n");
      res
        .status(200)
        .type("html")
        .set("Cache-Control", "no-store")
        .send(
          `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>Redirecting to JazzCash…</title></head><body>` +
            `<p>Redirecting to JazzCash to complete your payment…</p>` +
            `<form id="jazzcash-checkout" action="${deps.config.checkoutUrl as string}" method="POST">\n${fields}\n` +
            `    <noscript><button type="submit">Continue to JazzCash to pay</button></noscript>\n  </form>\n` +
            `  <script>document.getElementById("jazzcash-checkout").submit();</script></body></html>`,
        );
    }),
  );

  // -- Authenticated status lookup -----------------------------------------
  router.get(
    "/status/:txnRef",
    asyncHandler(async (req: Request, res: Response) => {
      const student = await authenticateStudent(deps.store, req);
      const txnRef = String(req.params.txnRef ?? "");
      if (!TXN_REF_PATTERN.test(txnRef)) {
        throw new ApiError(400, "invalid_request", "txnRef is not a valid Applyra transaction reference.");
      }
      const payments = await deps.store.listPayments(student.id);
      const payment = payments.find((p) => p.txnRef === txnRef);
      if (!payment) throw new ApiError(404, "not_found", "Payment not found.");
      res.status(200).json({ ok: true, payment: publicPaymentView(payment) });
    }),
  );

  return router;
}

/**
 * Prebuilt gateway router for the main server: config + store resolved
 * from the central settings()/getStore() singletons at mount time.
 */
export function jazzcashGatewayRouter(): Router {
  const s = settings();
  return createJazzcashGatewayRouter({
    config: jazzcashConfigFromSettings(s),
    store: getStore(),
  });
}
