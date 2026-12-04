/**
 * HTTP-level tests for the JazzCash gateway router (/api/jazzcash/*)
 * and for the handoff to the student-facing start flow
 * (POST /api/payments/jazzcash/start -> signed checkout-form URL).
 *
 * Run:  npm run test --workspace=server   (tsx --test)
 *
 * No real JazzCash calls are made: the inquiry step is stubbed, and
 * the "gateway" callbacks are signed locally with the test salt.
 */
import assert from "node:assert/strict";
import test from "node:test";
import express, { type Express } from "express";
import { errorHandler } from "../src/errors";
import { MemoryStore } from "../src/store/memory";
import { setStore } from "../src/store";
import { clearTestSettings, setTestSettings } from "../src/config/settings";
import type { Application, Payment, Student } from "../src/store/types";
import { paymentsRouter } from "../src/routes/payments";
import {
  computeSecureHash,
  pkrToPaisa,
  RESPONSE_HASH_FIELD_ORDER,
  type InquiryVerification,
  type JazzcashCallbackPayload,
  type JazzcashConfig,
} from "../src/payments/jazzcash";
import { createJazzcashGatewayRouter } from "../src/payments/routes";

const SALT = "test-integrity-salt-123";
const MERCHANT_ID = "TESTMERCHANT01";
const FEE_PKR = 2800;
const TXN_REF = "APPLYRA-123e4567-abcdef0123456789";

function testConfig(overrides: Partial<JazzcashConfig> = {}): JazzcashConfig {
  return {
    mode: "sandbox",
    merchantId: MERCHANT_ID,
    password: "test-password",
    integritySalt: SALT,
    checkoutUrl: "https://sandbox.jazzcash.test/checkout",
    inquiryUrl: "https://sandbox.jazzcash.test/inquiry",
    returnUrl: "https://applyra.test/api/jazzcash/callback",
    feePkr: FEE_PKR,
    configured: true,
    liveEnabled: false,
    ...overrides,
  };
}

function signedCallback(txnRef: string, amountPkr = FEE_PKR, extra: Record<string, string> = {}): JazzcashCallbackPayload {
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

const inquiryOk: InquiryVerification = { ok: true, responseCode: "000", raw: {} };
const inquiryFailed: InquiryVerification = { ok: false, reason: "inquiry_failed", responseCode: "999", detail: "Gateway said no." };

interface Seed {
  store: MemoryStore;
  alice: Student;
  bob: Student;
  app: Application;
  payment: Payment;
}

async function seed(): Promise<Seed> {
  const store = new MemoryStore();
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const alice = await store.createStudent({
    email: "alice@example.com",
    fullName: "Alice Test",
    passwordHash: "x",
    salt: "",
    role: "student",
    status: "active",
    freeCreditUsed: 1,
    emailVerified: 1,
    verifyCode: null,
    resetCode: null,
    sessionToken: "token-alice",
    sessionExpiresAt: future,
  });
  const bob = await store.createStudent({
    email: "bob@example.com",
    fullName: "Bob Test",
    passwordHash: "x",
    salt: "",
    role: "student",
    status: "active",
    freeCreditUsed: 1,
    emailVerified: 1,
    verifyCode: null,
    resetCode: null,
    sessionToken: "token-bob",
    sessionExpiresAt: future,
  });
  const app = await store.createApplication({
    studentId: alice.id,
    opportunityId: "opp-chevening",
    opportunityName: "Chevening",
    country: "UK",
    status: "Payment required",
    stage: 2,
    usesFreeCredit: false,
    authorizedAt: null,
  });
  const payment = await store.createPayment({
    studentId: alice.id,
    applicationId: app.id,
    amount: "9.99",
    currency: "USD",
    status: "Payment required",
    provider: "manual",
    txnRef: TXN_REF,
    amountPkr: FEE_PKR,
    gatewayStatus: "Initiated",
    gatewayFeePkr: null,
    netSettlementPkr: null,
    settlementStatus: "Not started",
  });
  await store.addPaymentEvent(payment.id, "initiated", { txnRef: TXN_REF, amountPkr: FEE_PKR });
  return { store, alice, bob, app, payment };
}

interface RunningApp {
  base: string;
  close: () => Promise<void>;
}

async function startApp(build: (app: Express) => void): Promise<RunningApp> {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  build(app);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function postForm(base: string, path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown; text: string }> {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    // not JSON — leave null
  }
  return { status: res.status, json, text };
}

async function postJson(base: string, path: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown; text: string }> {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    // not JSON
  }
  return { status: res.status, json, text };
}

// ---------------------------------------------------------------------------
// Gateway callback
// ---------------------------------------------------------------------------

test("callback: valid signed payload + confirming inquiry verifies and unlocks", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store, inquiryVerifier: async () => inquiryOk }));
  });
  try {
    const { status, json } = await postForm(running.base, "/api/jazzcash/callback", signedCallback(TXN_REF) as unknown as Record<string, string>);
    assert.equal(status, 200);
    assert.equal((json as { status: string }).status, "Verified");
    const payment = await s.store.getPayment(s.payment.id);
    assert.equal(payment?.status, "Verified");
    const app = await s.store.getApplication(s.app.id);
    assert.equal(app?.status, "Eligibility review");
  } finally {
    await running.close();
  }
});

test("callback: fake-success redirect (bad signature) fails and the application stays locked", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store, inquiryVerifier: async () => inquiryOk }));
  });
  try {
    const forged = { ...(signedCallback(TXN_REF) as unknown as Record<string, string>), pp_ResponseMessage: "Approved (forged)" };
    const { status, json } = await postForm(running.base, "/api/jazzcash/callback", forged);
    assert.equal(status, 200);
    assert.equal((json as { status: string }).status, "Failed");
    const payment = await s.store.getPayment(s.payment.id);
    assert.equal(payment?.status, "Failed");
    const app = await s.store.getApplication(s.app.id);
    assert.equal(app?.status, "Payment required", "application must stay locked");
  } finally {
    await running.close();
  }
});

test("callback: amount mismatch is rejected even with a valid signature", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store, inquiryVerifier: async () => inquiryOk }));
  });
  try {
    const { json } = await postForm(running.base, "/api/jazzcash/callback", signedCallback(TXN_REF, 100) as unknown as Record<string, string>);
    assert.equal((json as { status: string }).status, "Failed");
    assert.equal((json as { reason: string }).reason, "amount_mismatch");
    const payment = await s.store.getPayment(s.payment.id);
    assert.equal(payment?.status, "Failed");
  } finally {
    await running.close();
  }
});

test("callback: valid callback but failing inquiry stays locked", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store, inquiryVerifier: async () => inquiryFailed }));
  });
  try {
    const { json } = await postForm(running.base, "/api/jazzcash/callback", signedCallback(TXN_REF) as unknown as Record<string, string>);
    assert.equal((json as { status: string }).status, "Failed");
    const app = await s.store.getApplication(s.app.id);
    assert.equal(app?.status, "Payment required");
  } finally {
    await running.close();
  }
});

test("callback: inquiry not configured keeps the payment pending (never unlocks)", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use(
      "/api/jazzcash",
      createJazzcashGatewayRouter({
        config: testConfig({ inquiryUrl: undefined }),
        store: s.store,
        // No stub verifier: the real inquiry reports not-configured.
      }),
    );
  });
  try {
    const { json } = await postForm(running.base, "/api/jazzcash/callback", signedCallback(TXN_REF) as unknown as Record<string, string>);
    assert.equal((json as { reason: string }).reason, "inquiry_not_configured");
    const payment = await s.store.getPayment(s.payment.id);
    assert.notEqual(payment?.status, "Verified");
    const app = await s.store.getApplication(s.app.id);
    assert.equal(app?.status, "Payment required");
  } finally {
    await running.close();
  }
});

test("callback: unknown txn ref is a 404 and verifies nothing", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store, inquiryVerifier: async () => inquiryOk }));
  });
  try {
    const { status } = await postForm(
      running.base,
      "/api/jazzcash/callback",
      signedCallback("APPLYRA-123e4567-0000000000000000") as unknown as Record<string, string>,
    );
    assert.equal(status, 404);
  } finally {
    await running.close();
  }
});

test("callback: replay after verification is idempotent (already_verified)", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store, inquiryVerifier: async () => inquiryOk }));
  });
  try {
    await postForm(running.base, "/api/jazzcash/callback", signedCallback(TXN_REF) as unknown as Record<string, string>);
    const { json } = await postForm(running.base, "/api/jazzcash/callback", signedCallback(TXN_REF) as unknown as Record<string, string>);
    assert.equal((json as { status: string }).status, "Verified");
    assert.equal((json as { alreadyVerified: boolean }).alreadyVerified, true);
    const payment = await s.store.getPayment(s.payment.id);
    assert.equal(payment?.status, "Verified");
  } finally {
    await running.close();
  }
});

test("callback: malformed payload is a 400", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store }));
  });
  try {
    const { status } = await postForm(running.base, "/api/jazzcash/callback", { pp_TxnRefNo: TXN_REF });
    assert.equal(status, 400);
  } finally {
    await running.close();
  }
});

// ---------------------------------------------------------------------------
// Checkout form
// ---------------------------------------------------------------------------

test("checkout-form: serves a signed auto-submit form; salt never leaks", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store }));
  });
  try {
    const res = await fetch(`${running.base}/api/jazzcash/checkout-form?txnRef=${TXN_REF}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('action="https://sandbox.jazzcash.test/checkout"'));
    assert.ok(html.includes('name="pp_SecureHash"'));
    assert.ok(html.includes(`value="${TXN_REF}"`));
    assert.ok(!html.includes(SALT), "integrity salt must never appear in the served form");
  } finally {
    await running.close();
  }
});

test("checkout-form: unknown txn ref is a 404; unconfigured gateway is a 503", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store }));
    app.use(
      "/unconfigured",
      createJazzcashGatewayRouter({ config: testConfig({ checkoutUrl: undefined, configured: false }), store: s.store }),
    );
  });
  try {
    const missing = await fetch(`${running.base}/api/jazzcash/checkout-form?txnRef=APPLYRA-123e4567-0000000000000000`);
    assert.equal(missing.status, 404);
    const unconfigured = await fetch(`${running.base}/unconfigured/checkout-form?txnRef=${TXN_REF}`);
    assert.equal(unconfigured.status, 503);
  } finally {
    await running.close();
  }
});

// ---------------------------------------------------------------------------
// Status lookup
// ---------------------------------------------------------------------------

test("status: owner sees their payment without secrets; others get 404; no token gets 401", async () => {
  const s = await seed();
  const running = await startApp((app) => {
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store }));
  });
  try {
    const own = await fetch(`${running.base}/api/jazzcash/status/${TXN_REF}`, { headers: { Authorization: "Bearer token-alice" } });
    assert.equal(own.status, 200);
    const body = (await own.json()) as { payment: Record<string, unknown> };
    assert.equal(body.payment.txnRef, TXN_REF);
    assert.equal(body.payment.status, "Payment required");
    const serialized = JSON.stringify(body);
    assert.ok(!serialized.includes(SALT), "salt must never appear in a status response");
    assert.ok(!serialized.includes("test-password"), "merchant password must never appear in a status response");

    const other = await fetch(`${running.base}/api/jazzcash/status/${TXN_REF}`, { headers: { Authorization: "Bearer token-bob" } });
    assert.equal(other.status, 404);

    const anon = await fetch(`${running.base}/api/jazzcash/status/${TXN_REF}`);
    assert.equal(anon.status, 401);

    const bad = await fetch(`${running.base}/api/jazzcash/status/not-a-txn-ref`, { headers: { Authorization: "Bearer token-alice" } });
    assert.equal(bad.status, 400);
  } finally {
    await running.close();
  }
});

// ---------------------------------------------------------------------------
// Handoff: student-facing start flow uses this module's signing
// ---------------------------------------------------------------------------

test("handoff: start returns checkoutReady + a working checkout-form URL (idempotent retry)", async () => {
  const s = await seed();
  setStore(s.store);
  setTestSettings({
    siteUrl: "http://127.0.0.1:9",
    jazzcashMode: "sandbox",
    jazzcashMerchantId: MERCHANT_ID,
    jazzcashPassword: "test-password",
    jazzcashIntegritySalt: SALT,
    jazzcashCheckoutUrl: "https://sandbox.jazzcash.test/checkout",
    jazzcashInquiryUrl: "https://sandbox.jazzcash.test/inquiry",
    jazzcashReturnUrl: "https://applyra.test/api/jazzcash/callback",
    jazzcashFeePkr: FEE_PKR,
  });
  const running = await startApp((app) => {
    app.use("/api/payments", paymentsRouter);
    app.use("/api/jazzcash", createJazzcashGatewayRouter({ config: testConfig(), store: s.store }));
  });
  try {
    const first = await postJson(running.base, "/api/payments/jazzcash/start", { token: "token-alice", paymentId: s.payment.id });
    assert.equal(first.status, 200);
    const firstBody = first.json as { checkoutReady: boolean; txnRef: string; redirectUrl: string | null; amountPkr: number };
    assert.equal(firstBody.checkoutReady, true);
    assert.equal(firstBody.txnRef, TXN_REF);
    assert.equal(firstBody.amountPkr, FEE_PKR);
    assert.ok(firstBody.redirectUrl?.includes(`/api/jazzcash/checkout-form?txnRef=${TXN_REF}`), String(firstBody.redirectUrl));

    // Idempotent retry: same payment row, same txn ref.
    const second = await postJson(running.base, "/api/payments/jazzcash/start", { token: "token-alice", paymentId: s.payment.id });
    const secondBody = second.json as { txnRef: string };
    assert.equal(secondBody.txnRef, TXN_REF);
    assert.equal((await s.store.listPayments(s.alice.id)).length, 1, "retry must reuse the same payment row");

    // The redirect URL actually serves the signed form.
    const redirectPath = new URL(firstBody.redirectUrl as string).pathname + new URL(firstBody.redirectUrl as string).search;
    const form = await fetch(`${running.base}${redirectPath}`);
    assert.equal(form.status, 200);
    const html = await form.text();
    assert.ok(html.includes('name="pp_SecureHash"'));
    assert.ok(!html.includes(SALT));
  } finally {
    await running.close();
    clearTestSettings();
  }
});
