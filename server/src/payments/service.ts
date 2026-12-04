/**
 * JazzCash gateway-callback service — orchestration against the Store.
 *
 * Flow (rebuild spec §5, preserved exactly):
 *   stored pending payment + callback -> verify callback (signature,
 *   amount, currency, txn ref, response code) -> server-to-server
 *   inquiry -> only then Verified + application unlocked.
 *
 * A browser redirect alone NEVER unlocks anything: this service only
 * runs for the gateway callback, and it only marks Verified when the
 * inquiry confirms the transaction. Every state change is written to
 * `payment_events` (initiated / callback_received / verified / failed).
 *
 * Payment statuses use the Store's values ("Pending" / "Verified" /
 * "Failed" — see src/store/types.ts). The rebuild spec §3 spells them
 * lowercase (pending/verified/failed); the Store is the seam both the
 * MemoryStore and the SupabaseStore implement, so this module speaks
 * the Store's values and the store/migration owner maps them to the DB
 * check constraint. See JAZZCASH.md.
 */
import type { Payment, Store } from "../store/types";
import {
  pkrToPaisa,
  verifyCallbackResponse,
  verifyWithJazzcashInquiry,
  type InquiryVerifier,
  type JazzcashCallbackPayload,
  type JazzcashConfig,
} from "./jazzcash";

export interface GatewayCallbackDeps {
  config: JazzcashConfig;
  store: Store;
  /** Override for tests; defaults to the real server-to-server inquiry. */
  inquiryVerifier?: InquiryVerifier;
}

export type GatewayCallbackOutcome =
  | { outcome: "verified"; payment: Payment }
  | { outcome: "failed"; payment: Payment; reason: string }
  | { outcome: "pending_verification"; payment: Payment; reason: string }
  | { outcome: "already_verified"; payment: Payment }
  | { outcome: "already_closed"; payment: Payment }
  | { outcome: "unknown_txn_ref"; txnRef: string };

/** Find a payment by its Applyra-generated txn ref (any student). */
export async function findPaymentByTxnRef(store: Store, txnRef: string): Promise<Payment | null> {
  // The Store has no indexed txn-ref lookup; listAllPayments is the
  // seam both stores implement. Migration 0005 should add a unique
  // index on payments.txn_ref so the Supabase implementation can swap
  // this for an indexed query (migration 0002 already has one for the
  // spec table: payments_txn_ref_idx).
  const all = await store.listAllPayments();
  return all.find((p) => p.txnRef === txnRef) ?? null;
}

/** Public shape of a payment — never includes secrets, hashes or passwords. */
export function publicPaymentView(p: Payment): Record<string, unknown> {
  return {
    txnRef: p.txnRef,
    applicationId: p.applicationId,
    amount: p.amount,
    currency: p.currency,
    amountPkr: p.amountPkr,
    status: p.status,
    provider: p.provider,
    gatewayStatus: p.gatewayStatus,
    settlementStatus: p.settlementStatus,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/** Strip anything secret-ish before a gateway payload is stored as an event. */
export function sanitizeGatewayPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...payload };
  delete copy.pp_Password;
  return copy;
}

/**
 * Handle one gateway callback/return for a payment.
 *
 * 1. Look up the payment by pp_TxnRefNo. Unknown ref -> unknown_txn_ref.
 * 2. Log `callback_received` (sanitized payload, server-side only).
 * 3. Already Verified -> already_verified (idempotent re-delivery).
 *    Cancelled/Refunded -> already_closed (never resurrected).
 * 4. Verify the callback against the stored row. Any mismatch ->
 *    status Failed + `failed` event, application stays locked.
 * 5. Server-to-server inquiry. Not configured -> keep Pending
 *    (pending_verification, never unlocked). Mismatch/error -> Failed.
 * 6. Inquiry ok -> status Verified + `verified` event + application
 *    "Payment required" -> "Eligibility review" (the paid transition
 *    the payments routes use).
 */
export async function handleGatewayCallback(
  deps: GatewayCallbackDeps,
  payload: JazzcashCallbackPayload,
): Promise<GatewayCallbackOutcome> {
  const { config, store } = deps;
  const txnRef = payload.pp_TxnRefNo;
  const payment = await findPaymentByTxnRef(store, txnRef);
  if (!payment) {
    return { outcome: "unknown_txn_ref", txnRef };
  }

  await store.addPaymentEvent(payment.id, "callback_received", sanitizeGatewayPayload(payload as unknown as Record<string, unknown>));

  if (payment.status === "Verified") {
    return { outcome: "already_verified", payment };
  }
  if (payment.status === "Cancelled" || payment.status === "Refunded") {
    return { outcome: "already_closed", payment };
  }

  // amountPkr is the JazzCash-side amount (Rs 2,800), set by the start
  // handler. Never fall back to payment.amount: the row is created as
  // USD 9.99 by the applications flow, which is not a PKR amount.
  const storedAmountPkr = payment.amountPkr ?? config.feePkr;
  const verification = verifyCallbackResponse(
    { txnRef: payment.txnRef as string, amountPkr: storedAmountPkr, currency: "PKR" },
    payload,
    config.integritySalt as string,
  );
  if (!verification.ok) {
    const reason = verification.reason as string;
    const updated = await store.updatePayment(payment.id, {
      status: "Failed",
      gatewayStatus: `Failed — ${reason}`,
    });
    await store.addPaymentEvent(payment.id, "failed", {
      reason,
      detail: verification.detail ?? "",
      responseCode: payload.pp_ResponseCode,
    });
    return { outcome: "failed", payment: updated ?? payment, reason };
  }

  const verifier = deps.inquiryVerifier ?? verifyWithJazzcashInquiry;
  const inquiry = await verifier({ config, txnRef: payment.txnRef as string, amountPkr: storedAmountPkr });
  if (!inquiry.ok && inquiry.reason === "inquiry_not_configured") {
    // Callback looked genuine but we cannot confirm it server-side:
    // keep the payment Pending for manual review. NEVER unlock.
    await store.updatePayment(payment.id, { gatewayStatus: "INQUIRY_NOT_CONFIGURED" });
    const current = (await store.getPayment(payment.id)) ?? payment;
    return { outcome: "pending_verification", payment: current, reason: "inquiry_not_configured" };
  }
  if (!inquiry.ok) {
    const reason = inquiry.reason ?? "inquiry_failed";
    const updated = await store.updatePayment(payment.id, {
      status: "Failed",
      gatewayStatus: `Failed — ${reason}`,
    });
    await store.addPaymentEvent(payment.id, "failed", {
      reason,
      detail: inquiry.detail ?? "",
      responseCode: inquiry.responseCode ?? payload.pp_ResponseCode,
    });
    return { outcome: "failed", payment: updated ?? payment, reason };
  }

  const verified = await store.updatePayment(payment.id, {
    status: "Verified",
    gatewayStatus: "Verified",
    settlementStatus: "Awaiting settlement",
  });
  await store.addPaymentEvent(payment.id, "verified", {
    code: inquiry.responseCode ?? "000",
    amountPaisa: pkrToPaisa(storedAmountPkr),
    txnRef: payment.txnRef,
    raw: inquiry.raw ?? {},
  });
  const app = await store.getApplication(payment.applicationId);
  if (app && (app.status === "Payment required" || app.status === "Draft")) {
    await store.updateApplication(app.id, { status: "Eligibility review" });
  }
  return { outcome: "verified", payment: verified ?? payment };
}
