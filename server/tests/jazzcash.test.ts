/**
 * Tests for the JazzCash signing / config / verification helpers.
 *
 * Run:  npm run test --workspace=server   (tsx --test)
 *
 * NOTE: there is no official golden test vector here — no JazzCash
 * credentials or merchant docs have been supplied. The signing tests
 * prove determinism, tamper-sensitivity and round-trip verification of
 * the implementation as written; the FIRST real sandbox transaction
 * must confirm the field order / hash construction against the
 * official docs (see JAZZCASH.md).
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCheckoutFields,
  buildCheckoutForm,
  computeSecureHash,
  DEFAULT_FEE_PKR,
  formatTxnDateTime,
  generateTxnRef,
  inquireTransaction,
  jazzcashConfigured,
  JAZZCASH_SUCCESS_RESPONSE_CODE,
  loadJazzcashConfig,
  paisaToPkr,
  pkrToPaisa,
  RESPONSE_HASH_FIELD_ORDER,
  resetInquiryHandler,
  setInquiryHandler,
  TXN_REF_PATTERN,
  verifyCallbackResponse,
  verifySecureHash,
  verifyWithJazzcashInquiry,
  type JazzcashCallbackPayload,
  type JazzcashConfig,
} from "../src/payments/jazzcash";
import { clearTestSettings, setTestSettings } from "../src/config/settings";

const SALT = "test-integrity-salt-123";
const MERCHANT_ID = "TESTMERCHANT01";

function testConfig(overrides: Partial<JazzcashConfig> = {}): JazzcashConfig {
  return {
    mode: "sandbox",
    merchantId: MERCHANT_ID,
    password: "test-password",
    integritySalt: SALT,
    checkoutUrl: "https://sandbox.jazzcash.test/checkout",
    inquiryUrl: "https://sandbox.jazzcash.test/inquiry",
    returnUrl: "https://applyra.test/api/jazzcash/callback",
    feePkr: 2800,
    configured: true,
    liveEnabled: false,
    ...overrides,
  };
}

/** A fully-populated, correctly signed callback payload for a txn ref. */
function signedCallback(txnRef: string, amountPkr = 2800, extra: Record<string, string> = {}): JazzcashCallbackPayload {
  const fields: Record<string, string> = {
    pp_Amount: String(pkrToPaisa(amountPkr)),
    pp_BillReference: txnRef,
    pp_Description: "Applyra application fee",
    pp_Language: "EN",
    pp_MerchantID: MERCHANT_ID,
    pp_ResponseCode: "000",
    pp_ResponseMessage: "Approved",
    pp_TxnCurrency: "PKR",
    pp_TxnDateTime: "20261204120000",
    pp_TxnRefNo: txnRef,
    pp_TxnType: "MWALLET",
    ...extra,
  };
  fields.pp_SecureHash = computeSecureHash(fields, SALT, RESPONSE_HASH_FIELD_ORDER);
  return fields as unknown as JazzcashCallbackPayload;
}

// ---------------------------------------------------------------------------
// Config loader
// ---------------------------------------------------------------------------

test("config: sandbox is the default, live is disabled without config", () => {
  const c = loadJazzcashConfig({}, {});
  assert.equal(c.mode, "sandbox");
  assert.equal(c.liveEnabled, false);
  assert.equal(c.configured, false);
  assert.equal(c.feePkr, DEFAULT_FEE_PKR);
  assert.equal(c.feePkr, 2800);
});

test("config: fee override is honoured, invalid fee throws", () => {
  assert.equal(loadJazzcashConfig({ feePkr: 5000 }, {}).feePkr, 5000);
  assert.equal(loadJazzcashConfig({}, { JAZZCASH_FEE_PKR: "3500" }).feePkr, 3500);
  assert.throws(() => loadJazzcashConfig({ feePkr: 0 }, {}), /JAZZCASH_FEE_PKR/);
  assert.throws(() => loadJazzcashConfig({ feePkr: -10 }, {}), /JAZZCASH_FEE_PKR/);
  assert.throws(() => loadJazzcashConfig({}, { JAZZCASH_FEE_PKR: "abc" }), /JAZZCASH_FEE_PKR/);
});

test("config: live mode without credentials throws (live stays disabled)", () => {
  assert.throws(() => loadJazzcashConfig({ mode: "live" }, {}), /production credentials are incomplete/);
  const live = loadJazzcashConfig({
    mode: "live",
    merchantId: "LIVE123",
    password: "pw",
    integritySalt: "salt",
    checkoutUrl: "https://live.example/checkout",
    inquiryUrl: "https://live.example/inquiry",
    returnUrl: "https://applyra.test/api/jazzcash/callback",
  });
  assert.equal(live.mode, "live");
  assert.equal(live.liveEnabled, true);
  assert.equal(live.configured, true);
});

test("config: configured is true only when every checkout field is present", () => {
  const base = {
    merchantId: MERCHANT_ID,
    password: "test-password",
    integritySalt: SALT,
    checkoutUrl: "https://sandbox.jazzcash.test/checkout",
    returnUrl: "https://applyra.test/api/jazzcash/callback",
  };
  assert.equal(loadJazzcashConfig(base, {}).configured, true);
  assert.equal(loadJazzcashConfig({ ...base, checkoutUrl: undefined }, {}).configured, false);
  assert.equal(loadJazzcashConfig({ ...base, returnUrl: undefined }, {}).configured, false);
  assert.equal(loadJazzcashConfig({ ...base, integritySalt: undefined }, {}).configured, false);
  assert.equal(loadJazzcashConfig({ ...base, merchantId: undefined }, {}).configured, false);
});

// ---------------------------------------------------------------------------
// Txn refs + amounts
// ---------------------------------------------------------------------------

test("txn ref: format APPLYRA-<id>-<random>, unique across 200 generations", () => {
  const appId = "123e4567-e89b-12d3-a456-426614174000";
  const refs = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const ref = generateTxnRef(appId);
    assert.match(ref, TXN_REF_PATTERN, ref);
    assert.ok(ref.startsWith("APPLYRA-123e4567-"), ref);
    refs.add(ref);
  }
  assert.equal(refs.size, 200);
  assert.notEqual(generateTxnRef(appId), generateTxnRef("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"));
  assert.throws(() => generateTxnRef("short"), /too short/);
});

test("amounts: Rs 2,800 fee is 280,000 paisa, round-trips", () => {
  assert.equal(pkrToPaisa(2800), 280000);
  assert.equal(pkrToPaisa(9.99), 999);
  assert.equal(paisaToPkr(280000), 2800);
});

// ---------------------------------------------------------------------------
// Signing
// ---------------------------------------------------------------------------

test("signing: deterministic, salt-sensitive, tamper-sensitive, 64-char uppercase hex", () => {
  const fields = buildCheckoutFields(testConfig(), { txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800, now: new Date("2026-12-04T12:00:00Z") });
  const h1 = computeSecureHash(fields, SALT);
  const h2 = computeSecureHash(fields, SALT);
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9A-F]{64}$/);
  assert.equal(fields.pp_SecureHash, h1);
  assert.notEqual(computeSecureHash(fields, "different-salt"), h1);
  const tampered = { ...fields, pp_Amount: "1" };
  assert.notEqual(computeSecureHash(tampered, SALT), h1);
  assert.equal(verifySecureHash(fields, h1, SALT), true);
  assert.equal(verifySecureHash(tampered, h1, SALT), false);
  assert.equal(verifySecureHash(fields, "00", SALT), false);
  assert.throws(() => computeSecureHash({ pp_Amount: "1" }, SALT), /missing fields/);
});

test("checkout fields: paisa amount, PKR currency, hash present, salt never included", () => {
  const config = testConfig();
  const fields = buildCheckoutFields(config, { txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800 });
  assert.equal(fields.pp_Amount, "280000");
  assert.equal(fields.pp_TxnCurrency, "PKR");
  assert.equal(fields.pp_TxnRefNo, "APPLYRA-123e4567-abcdef0123456789");
  assert.equal(fields.pp_BillReference, "APPLYRA-123e4567-abcdef0123456789");
  assert.equal(fields.pp_MerchantID, MERCHANT_ID);
  assert.ok(fields.pp_SecureHash);
  assert.ok(!Object.values(fields).includes(SALT), "integrity salt must never appear in checkout fields");
  assert.equal(formatTxnDateTime(new Date("2026-12-04T12:00:00Z")), "20261204120000");
});

test("checkout form: action is the checkout URL, HTML escapes values", () => {
  const config = testConfig();
  const form = buildCheckoutForm(config, {
    txnRef: "APPLYRA-123e4567-abcdef0123456789",
    amountPkr: 2800,
    description: 'Fee <script>"x"</script> & more',
  });
  assert.equal(form.action, config.checkoutUrl);
  assert.equal(form.method, "POST");
  assert.ok(form.autoSubmitHtml.includes('action="https://sandbox.jazzcash.test/checkout"'));
  assert.ok(!form.autoSubmitHtml.includes("<script>\"x\"</script>"), "description must be HTML-escaped");
  assert.ok(form.autoSubmitHtml.includes("&lt;script&gt;"));
  assert.ok(!form.autoSubmitHtml.includes(SALT), "salt must never appear in the form HTML");
});

test("checkout fields: throws when gateway is not configured", () => {
  const config = testConfig({ checkoutUrl: undefined, configured: false });
  assert.throws(() => buildCheckoutFields(config, { txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800 }), /not configured/);
});

// ---------------------------------------------------------------------------
// Callback verification
// ---------------------------------------------------------------------------

test("callback verification: valid signed success payload verifies", () => {
  const txnRef = "APPLYRA-123e4567-abcdef0123456789";
  const result = verifyCallbackResponse(
    { txnRef, amountPkr: 2800, currency: "PKR" },
    signedCallback(txnRef),
    SALT,
  );
  assert.equal(result.ok, true);
  assert.equal(result.reason, undefined);
});

test("callback verification: amount mismatch is rejected", () => {
  const txnRef = "APPLYRA-123e4567-abcdef0123456789";
  const result = verifyCallbackResponse(
    { txnRef, amountPkr: 2800, currency: "PKR" },
    signedCallback(txnRef, 100),
    SALT,
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "amount_mismatch");
});

test("callback verification: currency mismatch is rejected", () => {
  const txnRef = "APPLYRA-123e4567-abcdef0123456789";
  const payload = signedCallback(txnRef, 2800, { pp_TxnCurrency: "USD" });
  // Re-signing with USD still fails the currency check (not the hash).
  const result = verifyCallbackResponse({ txnRef, amountPkr: 2800, currency: "PKR" }, payload, SALT);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "currency_mismatch");
});

test("callback verification: wrong txn ref is rejected", () => {
  const result = verifyCallbackResponse(
    { txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800, currency: "PKR" },
    signedCallback("APPLYRA-123e4567-0000000000000000"),
    SALT,
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "txn_ref_mismatch");
});

test("callback verification: fake success redirect (bad signature) is rejected", () => {
  const txnRef = "APPLYRA-123e4567-abcdef0123456789";
  const payload = signedCallback(txnRef);
  // Attacker replays a success code but cannot forge the hash: tamper
  // the payload after signing.
  const forged = { ...payload, pp_ResponseMessage: "Approved (forged)" };
  const result = verifyCallbackResponse({ txnRef, amountPkr: 2800, currency: "PKR" }, forged, SALT);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "signature_mismatch");
});

test("callback verification: non-success response code is rejected", () => {
  const txnRef = "APPLYRA-123e4567-abcdef0123456789";
  const payload = signedCallback(txnRef, 2800, { pp_ResponseCode: "121", pp_ResponseMessage: "Pending" });
  const result = verifyCallbackResponse({ txnRef, amountPkr: 2800, currency: "PKR" }, payload, SALT);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "response_not_success");
});

test("callback verification: missing hash is unverifiable (fail closed)", () => {
  const txnRef = "APPLYRA-123e4567-abcdef0123456789";
  const payload = signedCallback(txnRef);
  delete payload.pp_SecureHash;
  const result = verifyCallbackResponse({ txnRef, amountPkr: 2800, currency: "PKR" }, payload, SALT);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "signature_unverifiable");
});

test("callback verification: missing required fields are rejected", () => {
  const result = verifyCallbackResponse(
    { txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800, currency: "PKR" },
    { pp_TxnRefNo: "APPLYRA-123e4567-abcdef0123456789" } as unknown as JazzcashCallbackPayload,
    SALT,
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "missing_fields");
});

test("callback verification: success code constant is 000", () => {
  assert.equal(JAZZCASH_SUCCESS_RESPONSE_CODE, "000");
});

// ---------------------------------------------------------------------------
// Inquiry
// ---------------------------------------------------------------------------

test("inquiry: matching gateway response verifies", async () => {
  const config = testConfig();
  const fetchStub = (async () => {
    const body = JSON.stringify({
      pp_ResponseCode: "000",
      pp_TxnRefNo: "APPLYRA-123e4567-abcdef0123456789",
      pp_Amount: "280000",
      pp_TxnCurrency: "PKR",
    });
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  const result = await verifyWithJazzcashInquiry(
    { config, txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800 },
    fetchStub,
  );
  assert.equal(result.ok, true);
  assert.equal(result.responseCode, "000");
});

test("inquiry: amount mismatch in gateway response is rejected", async () => {
  const config = testConfig();
  const fetchStub = (async () => {
    return new Response(JSON.stringify({ pp_ResponseCode: "000", pp_TxnRefNo: "APPLYRA-123e4567-abcdef0123456789", pp_Amount: "100", pp_TxnCurrency: "PKR" }), { status: 200 });
  }) as unknown as typeof fetch;
  const result = await verifyWithJazzcashInquiry(
    { config, txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800 },
    fetchStub,
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "inquiry_mismatch");
});

test("inquiry: network failure fails closed (never verifies)", async () => {
  const config = testConfig();
  const failingFetch = (async () => {
    throw new Error("ECONNREFUSED");
  }) as unknown as typeof fetch;
  const result = await verifyWithJazzcashInquiry(
    { config, txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800 },
    failingFetch,
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "inquiry_error");
});

test("inquiry: missing inquiry URL fails closed as not configured", async () => {
  const config = testConfig({ inquiryUrl: undefined });
  const result = await verifyWithJazzcashInquiry(
    { config, txnRef: "APPLYRA-123e4567-abcdef0123456789", amountPkr: 2800 },
    (async () => new Response("{}")) as unknown as typeof fetch,
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, "inquiry_not_configured");
});

// ---------------------------------------------------------------------------
// Inquiry handler seam (used by src/routes/payments.ts)
// ---------------------------------------------------------------------------

test("inquiry seam: default handler reports unanswered (fail closed)", async () => {
  resetInquiryHandler();
  setTestSettings({
    jazzcashMerchantId: undefined,
    jazzcashPassword: undefined,
    jazzcashIntegritySalt: undefined,
    jazzcashInquiryUrl: undefined,
  });
  try {
    const result = await inquireTransaction("APPLYRA-123e4567-abcdef0123456789");
    assert.equal(result.answered, false);
  } finally {
    clearTestSettings();
  }
});

test("inquiry seam: injected handler is used, reset restores the default", async () => {
  setInquiryHandler(async (txnRef) => ({ answered: true, code: "000", amountPaisa: 280000, txnRef }));
  try {
    const result = await inquireTransaction("APPLYRA-123e4567-abcdef0123456789");
    assert.equal(result.answered, true);
    assert.equal(result.code, "000");
    assert.equal(result.amountPaisa, 280000);
  } finally {
    resetInquiryHandler();
  }
  const after = await inquireTransaction("APPLYRA-123e4567-abcdef0123456789");
  assert.equal(after.answered, false);
});

test("jazzcashConfigured: false without credentials, true with them", () => {
  clearTestSettings();
  assert.equal(jazzcashConfigured(), false);
  setTestSettings({ jazzcashMerchantId: "M1", jazzcashPassword: "pw", jazzcashIntegritySalt: "salt" });
  try {
    assert.equal(jazzcashConfigured(), true);
  } finally {
    clearTestSettings();
  }
});
