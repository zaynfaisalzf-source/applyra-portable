/**
 * JazzCash hosted-checkout module — request signing, hosted-checkout
 * payload construction, and the server-to-server inquiry call.
 *
 * This module is the narrow interface the REST routes depend on, so the
 * routes never duplicate signing logic. It replaces the earlier stub:
 * `buildCheckoutRedirect` now returns a real same-origin URL that serves
 * the signed auto-submit form, and `inquireTransaction` now performs the
 * real server-to-server inquiry when credentials are set.
 *
 * READ FIRST — what is verified and what is not:
 * ------------------------------------------------
 * - NO JazzCash credentials, merchant docs, or sandbox test transactions
 *   exist for this project yet. Nothing in this file has been verified
 *   against JazzCash's live/sandbox gateway.
 * - The `pp_` field names, the secure-hash field orders, the HMAC-SHA256
 *   construction, the `MWALLET` txn type, the `000` success code, and the
 *   "amount is in paisa" rule follow the JazzCash merchant integration
 *   docs as commonly published — but they MUST be confirmed against the
 *   official JazzCash merchant docs Bilal receives on onboarding, and
 *   corrected in the marked constants, BEFORE the first sandbox payment
 *   is trusted. Every such spot is marked UNVERIFIED.
 * - The module is fail-closed by design: if the signature cannot be
 *   recomputed, or the inquiry step cannot run, the payment is NEVER
 *   marked verified and the application stays locked. A browser redirect
 *   alone never unlocks anything.
 * - Secrets (merchant password, integrity salt) are read from env only,
 *   never logged, never returned by any endpoint, and never appear in a
 *   checkout field except `pp_Password`, which JazzCash's own hosted-form
 *   protocol requires the browser to POST to the JazzCash checkout URL
 *   over HTTPS (see buildCheckoutFields). The integrity salt is NEVER
 *   sent to the browser.
 * - Applyra never collects or stores card details. The student pays on
 *   JazzCash's hosted page (Visa/Mastercard + JazzCash Wallet).
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { settings, type Settings } from "../config/settings";

export type JazzcashMode = "sandbox" | "live";

/** Server-side default fee per paid application: Rs 2,800 PKR ($9.99). */
export const DEFAULT_FEE_PKR = 2800;
export const CURRENCY_PKR = "PKR";

/** UNVERIFIED: JazzCash success response code, per published merchant docs. */
export const JAZZCASH_SUCCESS_RESPONSE_CODE = "000";

/** `APPLYRA-<first 8 hex of the application id>-<16 random hex chars>`. */
export const TXN_REF_PATTERN = /^APPLYRA-[0-9a-f]{8}-[0-9a-f]{16}$/;

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export interface JazzcashConfigInput {
  mode?: string | undefined;
  merchantId?: string | undefined;
  password?: string | undefined;
  integritySalt?: string | undefined;
  checkoutUrl?: string | undefined;
  inquiryUrl?: string | undefined;
  returnUrl?: string | undefined;
  feePkr?: number | string | undefined;
}

export interface JazzcashConfig {
  mode: JazzcashMode;
  merchantId: string | undefined;
  password: string | undefined;
  integritySalt: string | undefined;
  checkoutUrl: string | undefined;
  inquiryUrl: string | undefined;
  returnUrl: string | undefined;
  feePkr: number;
  /** All fields needed to build a signed checkout request are present. */
  configured: boolean;
  /** True only when mode is "live" AND production credentials are present. */
  liveEnabled: boolean;
}

function envOr(input: string | undefined, name: string, env: NodeJS.ProcessEnv): string | undefined {
  return input ?? env[name] ?? undefined;
}

/**
 * Load JazzCash config. `input` wins over `env` (the server passes the
 * central settings() object via jazzcashConfigFromSettings; tests pass
 * explicit values or a fake env).
 *
 * - Mode defaults to "sandbox". Anything other than "live" is sandbox.
 * - Live mode WITHOUT full production credentials throws: live is never
 *   silently half-enabled.
 * - Fee defaults to 2800 PKR; a non-positive/non-integer fee throws.
 */
export function loadJazzcashConfig(
  input: JazzcashConfigInput = {},
  env: NodeJS.ProcessEnv = process.env,
): JazzcashConfig {
  const mode: JazzcashMode = (input.mode ?? env.JAZZCASH_MODE) === "live" ? "live" : "sandbox";
  const merchantId = envOr(input.merchantId, "JAZZCASH_MERCHANT_ID", env);
  const password = envOr(input.password, "JAZZCASH_PASSWORD", env);
  const integritySalt = envOr(input.integritySalt, "JAZZCASH_INTEGRITY_SALT", env);
  const checkoutUrl = envOr(input.checkoutUrl, "JAZZCASH_CHECKOUT_URL", env);
  const inquiryUrl = envOr(input.inquiryUrl, "JAZZCASH_INQUIRY_URL", env);
  const returnUrl = envOr(input.returnUrl, "JAZZCASH_RETURN_URL", env);

  const feeRaw = input.feePkr ?? env.JAZZCASH_FEE_PKR ?? DEFAULT_FEE_PKR;
  const feePkr = typeof feeRaw === "number" ? feeRaw : Number(feeRaw);
  if (!Number.isInteger(feePkr) || feePkr <= 0) {
    throw new Error(`Invalid JAZZCASH_FEE_PKR: ${String(feeRaw)} (must be a positive integer, PKR)`);
  }

  const configured = Boolean(merchantId && password && integritySalt && checkoutUrl && returnUrl);
  const liveEnabled = Boolean(
    mode === "live" && merchantId && password && integritySalt && checkoutUrl && inquiryUrl,
  );
  if (mode === "live" && !liveEnabled) {
    throw new Error(
      "JAZZCASH_MODE=live but production credentials are incomplete: " +
        "JAZZCASH_MERCHANT_ID, JAZZCASH_PASSWORD, JAZZCASH_INTEGRITY_SALT, " +
        "JAZZCASH_CHECKOUT_URL and JAZZCASH_INQUIRY_URL are all required for live mode. " +
        "Live stays DISABLED until merchant approval + production credentials.",
    );
  }

  return { mode, merchantId, password, integritySalt, checkoutUrl, inquiryUrl, returnUrl, feePkr, configured, liveEnabled };
}

/** Map the central settings() object onto a JazzcashConfig. */
export function jazzcashConfigFromSettings(s: Settings): JazzcashConfig {
  return loadJazzcashConfig({
    mode: s.jazzcashMode,
    merchantId: s.jazzcashMerchantId,
    password: s.jazzcashPassword,
    integritySalt: s.jazzcashIntegritySalt,
    checkoutUrl: s.jazzcashCheckoutUrl,
    inquiryUrl: s.jazzcashInquiryUrl,
    returnUrl: s.jazzcashReturnUrl,
    feePkr: s.jazzcashFeePkr,
  });
}

/** Throw when a signed checkout request cannot be built. */
export function assertJazzcashConfigured(config: JazzcashConfig): void {
  if (!config.configured) {
    throw new Error(
      "JazzCash is not configured: set JAZZCASH_MERCHANT_ID, JAZZCASH_PASSWORD, " +
        "JAZZCASH_INTEGRITY_SALT, JAZZCASH_CHECKOUT_URL and JAZZCASH_RETURN_URL " +
        "(sandbox credentials from JazzCash merchant onboarding).",
    );
  }
}

// ---------------------------------------------------------------------------
// Transaction references + amounts
// ---------------------------------------------------------------------------

/** Unique Applyra-generated reference: `APPLYRA-<id>-<random>`. */
export function generateTxnRef(applicationId: string): string {
  const compact = applicationId.replace(/-/g, "").toLowerCase();
  if (compact.length < 8) {
    throw new Error("generateTxnRef: applicationId is too short to derive a reference from");
  }
  return `APPLYRA-${compact.slice(0, 8)}-${randomBytes(8).toString("hex")}`;
}

/**
 * UNVERIFIED: JazzCash `pp_Amount` is in paisa (PKR x 100).
 * Rs 2,800 -> "280000". Confirm against the official merchant docs.
 */
export function pkrToPaisa(amountPkr: number): number {
  return Math.round(amountPkr * 100);
}

export function paisaToPkr(paisa: number): number {
  return paisa / 100;
}

/** JazzCash datetime format `YYYYMMDDHHMMSS` (UTC). */
export function formatTxnDateTime(date: Date): string {
  const p = (n: number, len = 2): string => String(n).padStart(len, "0");
  return (
    `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}` +
    `${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`
  );
}

// ---------------------------------------------------------------------------
// Request signing (HMAC-SHA256)
// ---------------------------------------------------------------------------

/**
 * UNVERIFIED — secure-hash field order, per the JazzCash merchant docs as
 * commonly published (alphabetical `pp_` order). The hash string is the
 * integrity salt, then each field value in this order, joined with "&":
 *
 *   salt & pp_Amount & pp_BillReference & pp_Description & pp_Language
 *   & pp_MerchantID & pp_Password & pp_ReturnURL & pp_TxnCurrency
 *   & pp_TxnDateTime & pp_TxnExpiryDateTime & pp_TxnRefNo & pp_TxnType
 *   & pp_Version
 *
 * HMAC-SHA256 with the integrity salt as the key; hex, upper-cased.
 * CONFIRM against the official merchant docs before the first sandbox
 * test — if the order or construction differs, change ONLY this constant
 * (and the response list below); every caller uses it.
 */
export const SECURE_HASH_FIELD_ORDER: readonly string[] = [
  "pp_Amount",
  "pp_BillReference",
  "pp_Description",
  "pp_Language",
  "pp_MerchantID",
  "pp_Password",
  "pp_ReturnURL",
  "pp_TxnCurrency",
  "pp_TxnDateTime",
  "pp_TxnExpiryDateTime",
  "pp_TxnRefNo",
  "pp_TxnType",
  "pp_Version",
];

/**
 * UNVERIFIED — fields the JazzCash *response* hash is computed over.
 * The response does not carry pp_Password / pp_ReturnURL / pp_Version, so
 * the response list is the request list minus those, plus the response
 * code/message. If sandbox callbacks always fail with
 * "signature_unverifiable", this list is the first thing to check against
 * the official docs. Fail-closed: a hash that cannot be recomputed is a
 * verification failure, never a pass.
 */
export const RESPONSE_HASH_FIELD_ORDER: readonly string[] = [
  "pp_Amount",
  "pp_BillReference",
  "pp_Description",
  "pp_Language",
  "pp_MerchantID",
  "pp_ResponseCode",
  "pp_ResponseMessage",
  "pp_TxnCurrency",
  "pp_TxnDateTime",
  "pp_TxnRefNo",
  "pp_TxnType",
];

/**
 * UNVERIFIED — fields the server-to-server *inquiry* hash is computed over.
 * Confirm against the official inquiry API docs before trusting it.
 */
export const INQUIRY_HASH_FIELD_ORDER: readonly string[] = [
  "pp_MerchantID",
  "pp_Password",
  "pp_TxnDateTime",
  "pp_TxnRefNo",
  "pp_TxnType",
  "pp_Version",
];

/**
 * Compute the JazzCash secure hash for `fields`. Every field in
 * `fieldOrder` must be present and non-empty, otherwise this throws —
 * a hash over a partial field set would be meaningless.
 */
export function computeSecureHash(
  fields: Record<string, string>,
  integritySalt: string,
  fieldOrder: readonly string[] = SECURE_HASH_FIELD_ORDER,
): string {
  const missing = fieldOrder.filter((f) => fields[f] === undefined || fields[f] === "");
  if (missing.length > 0) {
    throw new Error(`computeSecureHash: missing fields for hash: ${missing.join(", ")}`);
  }
  const message = [integritySalt, ...fieldOrder.map((f) => fields[f] as string)].join("&");
  return createHmac("sha256", integritySalt).update(message, "utf8").digest("hex").toUpperCase();
}

/** Constant-time comparison of a provided hash against the recomputed one. */
export function verifySecureHash(
  fields: Record<string, string>,
  providedHash: string | undefined,
  integritySalt: string,
  fieldOrder: readonly string[] = SECURE_HASH_FIELD_ORDER,
): boolean {
  if (!providedHash) return false;
  let expected: string;
  try {
    expected = computeSecureHash(fields, integritySalt, fieldOrder);
  } catch {
    return false;
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(providedHash.toUpperCase(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Hosted-checkout form builder
// ---------------------------------------------------------------------------

export interface CheckoutFieldInput {
  txnRef: string;
  amountPkr: number;
  description?: string;
  now?: Date;
}

export interface CheckoutForm {
  /** The JazzCash hosted-checkout URL the browser POSTs to. */
  action: string;
  method: "POST";
  /** All `pp_` fields, including pp_SecureHash. Salt is never included. */
  fields: Record<string, string>;
  /** Ready-to-serve auto-submit form (values HTML-escaped). */
  autoSubmitHtml: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Build the signed hosted-checkout field set.
 *
 * NOTE on pp_Password: JazzCash's hosted-form protocol requires the
 * merchant password as a hidden form field POSTed to the JazzCash
 * checkout URL over HTTPS. It is sent ONLY to that URL, never logged,
 * never stored in the browser, and never returned by the status
 * endpoint. If JazzCash offers a server-side session/token API for this
 * merchant account, migrate to it and drop the password from the form.
 */
export function buildCheckoutFields(config: JazzcashConfig, input: CheckoutFieldInput): Record<string, string> {
  assertJazzcashConfigured(config);
  const now = input.now ?? new Date();
  const fields: Record<string, string> = {
    // UNVERIFIED: pp_Version "1.1" and pp_TxnType "MWALLET" (hosted
    // checkout covering card + wallet) per published merchant docs.
    pp_Version: "1.1",
    pp_TxnType: "MWALLET",
    pp_Language: "EN",
    pp_MerchantID: config.merchantId as string,
    pp_Password: config.password as string,
    pp_TxnRefNo: input.txnRef,
    pp_Amount: String(pkrToPaisa(input.amountPkr)),
    pp_TxnCurrency: CURRENCY_PKR,
    pp_TxnDateTime: formatTxnDateTime(now),
    // UNVERIFIED: checkout session expiry, 24h after initiation.
    pp_TxnExpiryDateTime: formatTxnDateTime(new Date(now.getTime() + 24 * 60 * 60 * 1000)),
    pp_BillReference: input.txnRef,
    pp_Description: input.description ?? "Applyra application fee",
    pp_ReturnURL: config.returnUrl as string,
  };
  fields.pp_SecureHash = computeSecureHash(fields, config.integritySalt as string);
  return fields;
}

export function buildCheckoutForm(config: JazzcashConfig, input: CheckoutFieldInput): CheckoutForm {
  const fields = buildCheckoutFields(config, input);
  const action = config.checkoutUrl as string;
  const inputs = Object.entries(fields)
    .map(([k, v]) => `    <input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}" />`)
    .join("\n");
  const autoSubmitHtml =
    `<form id="jazzcash-checkout" action="${escapeHtml(action)}" method="POST">\n` +
    `${inputs}\n` +
    `    <noscript><button type="submit">Continue to JazzCash to pay</button></noscript>\n` +
    `  </form>\n` +
    `  <script>document.getElementById("jazzcash-checkout").submit();</script>`;
  return { action, method: "POST", fields, autoSubmitHtml };
}

// ---------------------------------------------------------------------------
// Callback verification (gateway -> Applyra)
// ---------------------------------------------------------------------------

export interface JazzcashCallbackPayload {
  pp_TxnRefNo: string;
  pp_Amount: string;
  pp_TxnCurrency: string;
  pp_ResponseCode: string;
  pp_ResponseMessage?: string;
  pp_SecureHash?: string;
  pp_TxnType?: string;
  pp_TxnDateTime?: string;
  pp_BillReference?: string;
  pp_Description?: string;
  pp_Language?: string;
  pp_MerchantID?: string;
  [key: string]: string | undefined;
}

export interface StoredPaymentRef {
  txnRef: string;
  amountPkr: number;
  currency: string;
}

export type VerificationFailureReason =
  | "missing_fields"
  | "txn_ref_mismatch"
  | "signature_mismatch"
  | "signature_unverifiable"
  | "amount_mismatch"
  | "currency_mismatch"
  | "response_not_success";

export interface CallbackVerification {
  ok: boolean;
  reason?: VerificationFailureReason;
  detail?: string;
}

/**
 * Verify a JazzCash callback/return payload against the stored payment.
 * Checks, in order: required fields present -> txn ref matches the stored
 * row -> response signature recomputes (fail-closed if it cannot be) ->
 * amount (paisa) matches -> currency is PKR -> response code is success.
 * A browser redirect alone never satisfies this: the caller must also run
 * the server-to-server inquiry (verifyWithJazzcashInquiry) before
 * unlocking anything.
 */
export function verifyCallbackResponse(
  stored: StoredPaymentRef,
  payload: JazzcashCallbackPayload,
  integritySalt: string,
): CallbackVerification {
  if (!payload.pp_TxnRefNo || !payload.pp_Amount || !payload.pp_TxnCurrency || !payload.pp_ResponseCode) {
    return { ok: false, reason: "missing_fields", detail: "Callback is missing pp_TxnRefNo, pp_Amount, pp_TxnCurrency or pp_ResponseCode." };
  }
  if (payload.pp_TxnRefNo !== stored.txnRef) {
    return { ok: false, reason: "txn_ref_mismatch", detail: "Callback txn ref does not match the stored payment." };
  }
  const hashFields: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (typeof v === "string" && v !== "") hashFields[k] = v;
  }
  const hashPresent = typeof payload.pp_SecureHash === "string" && payload.pp_SecureHash !== "";
  const hashFieldsPresent = RESPONSE_HASH_FIELD_ORDER.every((f) => hashFields[f] !== undefined);
  if (!hashPresent || !hashFieldsPresent) {
    return {
      ok: false,
      reason: "signature_unverifiable",
      detail:
        "Callback signature cannot be recomputed: pp_SecureHash or a response-hash field is missing. " +
        "Check RESPONSE_HASH_FIELD_ORDER against the official JazzCash merchant docs.",
    };
  }
  if (!verifySecureHash(hashFields, payload.pp_SecureHash, integritySalt, RESPONSE_HASH_FIELD_ORDER)) {
    return { ok: false, reason: "signature_mismatch", detail: "Callback pp_SecureHash does not match the recomputed hash." };
  }
  const amountPaisa = Number(payload.pp_Amount);
  if (!Number.isInteger(amountPaisa) || amountPaisa !== pkrToPaisa(stored.amountPkr)) {
    return {
      ok: false,
      reason: "amount_mismatch",
      detail: `Callback amount ${payload.pp_Amount} paisa does not match stored ${pkrToPaisa(stored.amountPkr)} paisa.`,
    };
  }
  if (payload.pp_TxnCurrency !== CURRENCY_PKR || stored.currency !== CURRENCY_PKR) {
    return { ok: false, reason: "currency_mismatch", detail: `Expected currency PKR, got ${payload.pp_TxnCurrency}.` };
  }
  if (payload.pp_ResponseCode !== JAZZCASH_SUCCESS_RESPONSE_CODE) {
    return {
      ok: false,
      reason: "response_not_success",
      detail: `JazzCash response code ${payload.pp_ResponseCode}: ${payload.pp_ResponseMessage ?? "no message"}.`,
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Server-to-server inquiry verification
// ---------------------------------------------------------------------------

export interface InquiryResult {
  /** Did JazzCash answer the server-side inquiry at all? */
  answered: boolean;
  /** JazzCash response code, e.g. '000' = success, '121' = pending. */
  code?: string;
  /** Amount actually paid, in paisa (PKR x 100). */
  amountPaisa?: number;
  /** JazzCash transaction reference echoed back. */
  txnRef?: string;
  /** Raw gateway payload (server-side only, stored in payment_events). */
  raw?: Record<string, unknown>;
}

export type InquiryHandler = (txnRef: string) => Promise<InquiryResult>;

/** Rich result of the low-level inquiry call (used by the callback flow). */
export interface InquiryVerification {
  ok: boolean;
  reason?: "inquiry_not_configured" | "inquiry_error" | "inquiry_mismatch" | "inquiry_failed";
  responseCode?: string;
  detail?: string;
  /** Raw gateway response, server-side audit only — never send to a client. */
  raw?: unknown;
}

export type InquiryVerifier = (args: {
  config: JazzcashConfig;
  txnRef: string;
  amountPkr: number;
}) => Promise<InquiryVerification>;

/**
 * Verify a transaction directly with JazzCash (server-to-server).
 * This is the authoritative check: the callback handler must call it and
 * only unlock when it returns ok. UNVERIFIED: inquiry field names,
 * endpoint shape and response format must be confirmed against the
 * official JazzCash inquiry API docs; until then this function is the
 * documented integration point, not a proven call.
 */
export async function verifyWithJazzcashInquiry(
  args: { config: JazzcashConfig; txnRef: string; amountPkr: number },
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<InquiryVerification> {
  const { config, txnRef, amountPkr } = args;
  if (!config.inquiryUrl || !config.merchantId || !config.password || !config.integritySalt) {
    return {
      ok: false,
      reason: "inquiry_not_configured",
      detail: "JAZZCASH_INQUIRY_URL (or merchant credentials) is not set — server-side verification cannot run.",
    };
  }
  const now = new Date();
  const fields: Record<string, string> = {
    pp_Version: "1.1",
    pp_TxnType: "INQUIRY",
    pp_MerchantID: config.merchantId,
    pp_Password: config.password,
    pp_TxnRefNo: txnRef,
    pp_TxnDateTime: formatTxnDateTime(now),
  };
  try {
    fields.pp_SecureHash = computeSecureHash(fields, config.integritySalt, INQUIRY_HASH_FIELD_ORDER);
  } catch (err) {
    return { ok: false, reason: "inquiry_error", detail: `Could not sign inquiry request: ${(err as Error).message}` };
  }

  let res: Response;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      res = await fetchImpl(config.inquiryUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return { ok: false, reason: "inquiry_error", detail: `Inquiry request failed: ${(err as Error).message}` };
  }

  let raw: unknown;
  const text = await res.text();
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    // Some gateways answer form-encoded; accept that too.
    try {
      raw = Object.fromEntries(new URLSearchParams(text));
    } catch {
      raw = text;
    }
  }
  const r = (raw ?? {}) as Record<string, unknown>;
  const responseCode = typeof r.pp_ResponseCode === "string" ? r.pp_ResponseCode : undefined;
  if (responseCode !== JAZZCASH_SUCCESS_RESPONSE_CODE) {
    return { ok: false, reason: "inquiry_failed", responseCode, detail: `Inquiry response code ${responseCode ?? "missing"}.`, raw };
  }
  if (typeof r.pp_TxnRefNo === "string" && r.pp_TxnRefNo !== txnRef) {
    return { ok: false, reason: "inquiry_mismatch", responseCode, detail: "Inquiry txn ref does not match.", raw };
  }
  if (r.pp_Amount !== undefined && Number(r.pp_Amount) !== pkrToPaisa(amountPkr)) {
    return { ok: false, reason: "inquiry_mismatch", responseCode, detail: "Inquiry amount does not match the stored amount.", raw };
  }
  if (r.pp_TxnCurrency !== undefined && r.pp_TxnCurrency !== CURRENCY_PKR) {
    return { ok: false, reason: "inquiry_mismatch", responseCode, detail: "Inquiry currency is not PKR.", raw };
  }
  return { ok: true, responseCode, raw };
}

// ---------------------------------------------------------------------------
// Inquiry handler seam (used by src/routes/payments.ts)
// ---------------------------------------------------------------------------

/**
 * Default handler: no live inquiry until JazzCash sandbox credentials are
 * set. Returns answered:false so verification always fails closed.
 */
async function defaultInquiry(_txnRef: string): Promise<InquiryResult> {
  return { answered: false };
}

let inquiryHandler: InquiryHandler = defaultInquiry;

/** Tests (and the admin flow) inject a fake inquiry handler via this. */
export function setInquiryHandler(h: InquiryHandler): void {
  inquiryHandler = h;
}

export function resetInquiryHandler(): void {
  inquiryHandler = defaultInquiry;
}

/**
 * Server-side inquiry for one txn ref, in the shape the payment routes
 * consume. When no test handler is injected, this performs the real
 * inquiry against JAZZCASH_INQUIRY_URL; when the inquiry URL or
 * credentials are missing it returns answered:false (fail closed).
 * The caller compares amountPaisa/txnRef against the stored payment —
 * a code of "000" alone is never enough.
 */
export async function inquireTransaction(txnRef: string): Promise<InquiryResult> {
  if (inquiryHandler !== defaultInquiry) {
    return inquiryHandler(txnRef);
  }
  const s = settings();
  const config = jazzcashConfigFromSettings(s);
  const result = await verifyWithJazzcashInquiry({ config, txnRef, amountPkr: config.feePkr });
  if (result.reason === "inquiry_not_configured" || result.reason === "inquiry_error") {
    return { answered: false, raw: (result.raw as Record<string, unknown> | undefined) ?? {} };
  }
  const raw = (result.raw ?? {}) as Record<string, unknown>;
  const amountPaisa = typeof raw.pp_Amount === "string" || typeof raw.pp_Amount === "number" ? Number(raw.pp_Amount) : undefined;
  return {
    answered: true,
    code: result.responseCode,
    amountPaisa: Number.isInteger(amountPaisa) ? amountPaisa : undefined,
    txnRef: typeof raw.pp_TxnRefNo === "string" ? raw.pp_TxnRefNo : txnRef,
    raw,
  };
}

// ---------------------------------------------------------------------------
// Config presence + checkout redirect (used by src/routes/payments.ts)
// ---------------------------------------------------------------------------

/** Is the gateway configured (merchant credentials present)? */
export function jazzcashConfigured(): boolean {
  const s = settings();
  return Boolean(s.jazzcashMerchantId && s.jazzcashPassword && s.jazzcashIntegritySalt);
}

/**
 * Build the hosted-checkout redirect for a payment: a same-origin URL
 * that serves the signed auto-submit form (GET /api/jazzcash/
 * checkout-form?txnRef=...), which POSTs the signed `pp_` fields to
 * JazzCash. JazzCash's hosted form requires a POST, so a plain redirect
 * straight to the gateway URL cannot carry the payment — hence the
 * intermediate form page.
 *
 * Returns null when the gateway is not configured (credentials, checkout
 * URL or return URL missing) or the signed form cannot be built; the
 * caller treats null as "checkout not ready" and leaves the payment
 * in "Payment required".
 */
export function buildCheckoutRedirect(_paymentId: string, txnRef: string, _amountPkr: number): string | null {
  try {
    const s = settings();
    const config = jazzcashConfigFromSettings(s);
    if (!config.configured) return null;
    // Build once here so a signing problem is caught now, not in the
    // browser: if the fields cannot be signed, there is no checkout.
    buildCheckoutFields(config, { txnRef, amountPkr: _amountPkr });
    const base = s.siteUrl.replace(/\/$/, "");
    return `${base}/api/jazzcash/checkout-form?txnRef=${encodeURIComponent(txnRef)}`;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[jazzcash] buildCheckoutRedirect failed: ${(err as Error).message}`);
    return null;
  }
}
