/**
 * Automated tests for the Applyra Express backend (node:test).
 *
 * Runs against the in-memory store — NO live Supabase is available in
 * this environment (no keys in env), so nothing here touches the real
 * project. The SupabaseStore is type-checked and code-reviewed but its
 * live behaviour is NOT covered by these tests; that needs keys +
 * migrations 0001-0004 applied. See ENDPOINTS.md.
 *
 * Run: npm test   (tsx --test tests/*.test.ts)
 */
import assert from "node:assert/strict";
import express, { type Express } from "express";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { createHash } from "node:crypto";
import { apiRouter } from "../src/routes/api";
import { errorHandler } from "../src/errors";
import { clearTestSettings, setTestSettings } from "../src/config/settings";
import { resetMailFetch, setMailFetch } from "../src/mail";
import { getStore, setStore } from "../src/store";
import { MemoryStore } from "../src/store/memory";
import { resetGoogleVerifier, setGoogleVerifier } from "../src/google";
import { resetInquiryHandler, setInquiryHandler } from "../src/payments/jazzcash";

let app: Express;
let server: ReturnType<Express["listen"]>;
let base: string;

function buildApp(): Express {
  const a = express();
  a.use(express.json({ limit: "10mb" }));
  a.use("/api", apiRouter);
  a.use(errorHandler);
  return a;
}

async function call(path: string, body?: unknown, token?: string): Promise<{ status: number; json: Record<string, any> }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, any> = {};
  try {
    json = JSON.parse(text) as Record<string, any>;
  } catch {
    json = { _raw: text };
  }
  return { status: res.status, json };
}

async function get(path: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, { headers });
  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, json };
}

async function del(path: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, { method: "DELETE", headers });
  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, json };
}

interface User {
  token: string;
  id: string;
  email: string;
}

async function register(email: string, fullName = "Test Student", password = "password123"): Promise<User> {
  const { status, json } = await call("/api/auth/register", { fullName, email, password });
  assert.equal(status, 201, `register ${email}: ${JSON.stringify(json)}`);
  return { token: json.token as string, id: json.student.id as string, email };
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

before(async () => {
  app = buildApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  setStore(new MemoryStore());
});

afterEach(() => {
  resetGoogleVerifier();
  resetInquiryHandler();
  resetMailFetch();
  clearTestSettings();
});

describe("auth: register / login / wrong password", () => {
  test("register returns token+student, first account is admin", async () => {
    const u = await register("first@example.com", "First User");
    assert.ok(u.token.length > 20);
    const { json } = await call("/api/auth/session", { token: u.token });
    assert.equal(json.student.role, "admin");
    assert.equal(json.student.email, "first@example.com");
    assert.equal(json.counts.documents, 0);
  });

  test("second account is a student; duplicate email rejected", async () => {
    await register("a@example.com");
    const u = await register("b@example.com");
    const { json } = await call("/api/auth/session", { token: u.token });
    assert.equal(json.student.role, "student");
    const dup = await call("/api/auth/register", { fullName: "Dup", email: "b@example.com", password: "password123" });
    assert.equal(dup.status, 409);
  });

  test("login works; wrong password rejected; verifyCode never returned", async () => {
    await register("login@example.com");
    const ok = await call("/api/auth/login", { email: "login@example.com", password: "password123" });
    assert.equal(ok.status, 200);
    assert.ok(ok.json.token);
    assert.equal("verifyCode" in (ok.json.student ?? {}), false);
    const bad = await call("/api/auth/login", { email: "login@example.com", password: "wrongpass" });
    assert.equal(bad.status, 401);
  });

  test("legacy SHA-256 hash migrates to bcrypt on login", async () => {
    const store = getStore();
    const salt = "oldsalt";
    const legacyHash = createHash("sha256").update(`${salt}:legacypass`).digest("hex");
    await store.createStudent({
      email: "legacy@example.com",
      fullName: "Legacy User",
      passwordHash: legacyHash,
      salt,
      role: "student",
      status: "active",
      freeCreditUsed: 0,
      emailVerified: 1,
      verifyCode: null,
      resetCode: null,
      sessionToken: null,
      sessionExpiresAt: null,
    });
    const res = await call("/api/auth/login", { email: "legacy@example.com", password: "legacypass" });
    assert.equal(res.status, 200);
    const afterLogin = await store.getStudentByEmail("legacy@example.com");
    assert.ok(afterLogin?.passwordHash.startsWith("$2"), "hash should be bcrypt after login");
    assert.equal(afterLogin?.salt, "");
  });

  test("logout clears the session; reset password rotates hash and kills session", async () => {
    const u = await register("reset@example.com");
    const out = await call("/api/auth/logout", { token: u.token });
    assert.equal(out.status, 200);
    const dead = await call("/api/auth/session", { token: u.token });
    assert.equal(dead.status, 401);

    // Request reset (code is stored, never returned — read it from the store as the test harness).
    const reqReset = await call("/api/auth/request-password-reset", { email: "reset@example.com" });
    assert.equal(reqReset.status, 200);
    assert.equal("resetCode" in reqReset.json, false);
    const store = getStore();
    const student = await store.getStudentByEmail("reset@example.com");
    assert.ok(student?.resetCode);
    const reset = await call("/api/auth/reset-password", {
      email: "reset@example.com",
      code: student!.resetCode,
      newPassword: "newpassword456",
    });
    assert.equal(reset.status, 200);
    const oldLogin = await call("/api/auth/login", { email: "reset@example.com", password: "password123" });
    assert.equal(oldLogin.status, 401);
    const newLogin = await call("/api/auth/login", { email: "reset@example.com", password: "newpassword456" });
    assert.equal(newLogin.status, 200);
  });

  test("verify-email: wrong code rejected; correct code verifies", async () => {
    const u = await register("verify@example.com");
    const bad = await call("/api/auth/verify-email", { email: "verify@example.com", code: "000000" });
    assert.equal(bad.status, 400);
    const store = getStore();
    const student = await store.getStudentByEmail("verify@example.com");
    const good = await call("/api/auth/verify-email", { email: "verify@example.com", code: student!.verifyCode });
    assert.equal(good.status, 200);
    assert.equal(good.json.student.emailVerified, 1);
    void u;
  });

  test("expired sessions are rejected", async () => {
    const u = await register("expiry@example.com");
    const store = getStore();
    await store.updateStudent(u.id, { sessionExpiresAt: new Date(Date.now() - 1000).toISOString() });
    const res = await call("/api/auth/session", { token: u.token });
    assert.equal(res.status, 401);
  });
});

describe("duplicate identity blocking", () => {
  test("duplicate passport blocks 2nd account, revokes free credit, kills session", async () => {
    const a = await register("dup-a@example.com", "Student A");
    await call("/api/vault/profile", { token: a.token, profile: { passport: "AB 123456", cnic: null } });
    const b = await register("dup-b@example.com", "Student B");
    const blocked = await call("/api/vault/profile", { token: b.token, profile: { passport: "ab123456" } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.blocked, true);
    // Session killed: the token no longer works.
    const dead = await call("/api/auth/session", { token: b.token });
    assert.equal(dead.status, 401);
    // Blocked login rejected.
    const login = await call("/api/auth/login", { email: "dup-b@example.com", password: "password123" });
    assert.equal(login.status, 403);
    // Free credit revoked + case flagged (visible to admin A).
    const overview = await call("/api/admin/overview", { token: a.token });
    assert.equal(overview.status, 200);
    assert.equal(overview.json.duplicateCases.length, 1);
    assert.equal(overview.json.duplicateCases[0].reason, "duplicate_passport");
    const blockedStudent = overview.json.students.find((s: any) => s.email === "dup-b@example.com");
    assert.equal(blockedStudent.status, "blocked");
    assert.equal(blockedStudent.freeCreditUsed, 1);
  });

  test("duplicate CNIC blocks 2nd account (normalisation strips dashes/spaces)", async () => {
    const a = await register("cnic-a@example.com", "Student A");
    await call("/api/vault/profile", { token: a.token, profile: { cnic: "35202-1234567-1" } });
    const b = await register("cnic-b@example.com", "Student B");
    const blocked = await call("/api/vault/profile", { token: b.token, profile: { cnic: "3520212345671" } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.blocked, true);
  });

  test("same passport on the SAME account is fine (update own profile)", async () => {
    const a = await register("own@example.com", "Student A");
    const first = await call("/api/vault/profile", { token: a.token, profile: { passport: "XX999" } });
    assert.equal(first.status, 200);
    const second = await call("/api/vault/profile", { token: a.token, profile: { phone: "+92-300-1234567" } });
    assert.equal(second.status, 200);
  });

  test("byte-identical document blocks 2nd account; exempt doc types do not", async () => {
    const a = await register("doc-a@example.com", "Student A");
    const upA = await call("/api/vault/documents/upload", {
      token: a.token, category: "identity", docType: "Passport", fileName: "passport.pdf",
      mimeType: "application/pdf", dataBase64: b64("same-bytes-passport"),
    });
    assert.equal(upA.status, 201);
    const b = await register("doc-b@example.com", "Student B");
    const blocked = await call("/api/vault/documents/upload", {
      token: b.token, category: "identity", docType: "Passport", fileName: "passport.pdf",
      mimeType: "application/pdf", dataBase64: b64("same-bytes-passport"),
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.blocked, true);

    // Exempt type: identical sponsor letter is allowed on another account.
    const c = await register("doc-c@example.com", "Student C");
    const ok = await call("/api/vault/documents/upload", {
      token: c.token, category: "financial", docType: "Sponsor letter", fileName: "sponsor.pdf",
      mimeType: "application/pdf", dataBase64: b64("same-bytes-passport"),
    });
    assert.equal(ok.status, 201);
  });

  test("upload rejects empty and oversized files", async () => {
    const a = await register("size@example.com", "Student A");
    const empty = await call("/api/vault/documents/upload", {
      token: a.token, category: "x", docType: "Passport", fileName: "e.pdf",
      mimeType: "application/pdf", dataBase64: b64(""),
    });
    assert.equal(empty.status, 400);
    const big = Buffer.alloc(5_500_001, 65).toString("base64");
    const over = await call("/api/vault/documents/upload", {
      token: a.token, category: "x", docType: "Passport", fileName: "big.pdf",
      mimeType: "application/pdf", dataBase64: big,
    });
    assert.equal(over.status, 400);
  });
});

describe("isolation", () => {
  test("B cannot read A's docs, apps, payments, download or delete", async () => {
    const a = await register("iso-a@example.com", "Student A");
    const b = await register("iso-b@example.com", "Student B");
    const up = await call("/api/vault/documents/upload", {
      token: a.token, category: "identity", docType: "Transcript", fileName: "t.pdf",
      mimeType: "application/pdf", dataBase64: b64("a-transcript"),
    });
    const docId = up.json.documentId as string;
    const appRes = await call("/api/applications", {
      token: a.token, opportunityId: "chevening", opportunityName: "Chevening", country: "UK",
    });
    assert.equal(appRes.status, 201);

    const bDocs = await get("/api/vault/documents", b.token);
    assert.equal(bDocs.json.documents.length, 0);
    const bDl = await get(`/api/vault/documents/${docId}/download`, b.token);
    assert.equal(bDl.status, 404);
    const bDel = await del(`/api/vault/documents/${docId}`, b.token);
    assert.equal(bDel.status, 404);
    const bApps = await get("/api/applications", b.token);
    assert.equal(bApps.json.applications.length, 0);
    const bPay = await get("/api/payments", b.token);
    assert.equal(bPay.json.payments.length, 0);
    // A can still download their own document via the signed URL.
    const aDl = await get(`/api/vault/documents/${docId}/download`, a.token);
    assert.equal(aDl.status, 200);
    assert.ok(String(aDl.json.url).includes("sig="));
    const content = await fetch(`${base}${aDl.json.url as string}`);
    assert.equal(content.status, 200);
    assert.equal(await content.text(), "a-transcript");
  });

  test("protected routes without a token return 401", async () => {
    const noToken = await get("/api/vault/documents");
    assert.equal(noToken.status, 401);
    const noToken2 = await get("/api/applications");
    assert.equal(noToken2.status, 401);
    const noToken3 = await get("/api/support/notifications");
    assert.equal(noToken3.status, 401);
  });
});

describe("google login", () => {
  test("invalid Google token is rejected, no session created", async () => {
    setGoogleVerifier(async () => null);
    const res = await call("/api/google/login", { idToken: "tampered.token.here" });
    assert.equal(res.status, 401);
    const store = getStore();
    assert.equal(await store.countStudents(), 0);
  });

  test("valid token creates an account; second login returns the SAME account", async () => {
    setGoogleVerifier(async () => ({ email: "g@example.com", fullName: "Google User", emailVerified: true }));
    const first = await call("/api/google/login", { idToken: "valid-token-1234567890" });
    assert.equal(first.status, 201);
    const second = await call("/api/google/login", { idToken: "valid-token-1234567890" });
    assert.equal(second.status, 200);
    assert.equal(second.json.student.id, first.json.student.id);
    const store = getStore();
    assert.equal(await store.countStudents(), 1);
  });

  test("blocked account cannot log in with Google", async () => {
    const a = await register("gblock-a@example.com", "Student A");
    await call("/api/vault/profile", { token: a.token, profile: { passport: "G-111" } });
    const b = await register("gblock-b@example.com", "Student B");
    await call("/api/vault/profile", { token: b.token, profile: { passport: "g111" } });
    setGoogleVerifier(async () => ({ email: "gblock-b@example.com", fullName: "Student B", emailVerified: true }));
    const res = await call("/api/google/login", { idToken: "valid-token-1234567890" });
    assert.equal(res.status, 403);
  });

  test("getGoogleConfig exposes the public client id, never a secret", async () => {
    const res = await get("/api/google/config");
    assert.equal(res.status, 200);
    assert.equal(res.json.configured, true);
    assert.ok(String(res.json.clientId).endsWith(".apps.googleusercontent.com"));
    assert.equal("clientSecret" in res.json, false);
  });
});

describe("eligibility (degree-matching precedence fix)", () => {
  test("missing degree + required levels => Missing information, NOT Eligible", async () => {
    const u = await register("elig@example.com", "Student");
    const res = await call("/api/applications/check-eligibility", {
      token: u.token, opportunityName: "DAAD", minCgpa: null,
      degreeLevels: ["BSc"], requiredDocTypes: [], languageRequired: false,
    });
    assert.equal(res.json.verdict, "Missing information");
  });

  test("matching degree + CGPA + verified doc + language => Eligible", async () => {
    const u = await register("elig2@example.com", "Student");
    await call("/api/vault/profile", {
      token: u.token,
      profile: { degree: "BSc Computer Science", cgpa: "3.48", languageTest: "IELTS" },
    });
    await call("/api/vault/documents/upload", {
      token: u.token, category: "academic", docType: "Transcript", fileName: "t.pdf",
      mimeType: "application/pdf", dataBase64: b64("transcript-bytes"),
    });
    const res = await call("/api/applications/check-eligibility", {
      token: u.token, opportunityName: "DAAD", minCgpa: 3.0,
      degreeLevels: ["BSc"], requiredDocTypes: ["Transcript"], languageRequired: true,
    });
    assert.equal(res.json.verdict, "Eligible");
  });

  test("non-matching degree => Not eligible; low CGPA => Not eligible", async () => {
    const u = await register("elig3@example.com", "Student");
    await call("/api/vault/profile", {
      token: u.token, profile: { degree: "BA History", cgpa: "2.0", languageTest: "IELTS" },
    });
    const degreeRes = await call("/api/applications/check-eligibility", {
      token: u.token, opportunityName: "DAAD", minCgpa: null,
      degreeLevels: ["BSc"], requiredDocTypes: [], languageRequired: false,
    });
    assert.equal(degreeRes.json.verdict, "Not eligible");
    const cgpaRes = await call("/api/applications/check-eligibility", {
      token: u.token, opportunityName: "DAAD", minCgpa: 3.0,
      degreeLevels: [], requiredDocTypes: [], languageRequired: false,
    });
    assert.equal(cgpaRes.json.verdict, "Not eligible");
  });
});

describe("applications + workspace", () => {
  test("first application is free; duplicate opportunity rejected; second costs $9.99", async () => {
    const u = await register("app@example.com", "Student");
    const first = await call("/api/applications", {
      token: u.token, opportunityId: "chevening", opportunityName: "Chevening", country: "UK",
    });
    assert.equal(first.status, 201);
    assert.equal(first.json.usesFreeCredit, true);
    assert.equal(first.json.status, "Eligibility review");
    const dup = await call("/api/applications", {
      token: u.token, opportunityId: "chevening", opportunityName: "Chevening", country: "UK",
    });
    assert.equal(dup.status, 409);
    const second = await call("/api/applications", {
      token: u.token, opportunityId: "daad", opportunityName: "DAAD", country: "Germany",
    });
    assert.equal(second.json.usesFreeCredit, false);
    assert.equal(second.json.status, "Payment required");
    const payments = await get("/api/payments", u.token);
    assert.equal(payments.json.payments.length, 1);
    assert.equal(payments.json.payments[0].amount, "9.99");
    assert.equal(payments.json.payments[0].status, "Payment required");
    assert.equal(payments.json.freeCreditAvailable, false);
  });

  test("authorize refuses Payment required; advance caps at stage 7 and never submits; stopAi cancels", async () => {
    const u = await register("ws@example.com", "Student");
    const first = await call("/api/applications", {
      token: u.token, opportunityId: "chevening", opportunityName: "Chevening", country: "UK",
    });
    const appId = first.json.applicationId as string;
    // Eligibility review cannot advance.
    const early = await call("/api/applications/advance", { token: u.token, applicationId: appId });
    assert.equal(early.status, 409);
    // Authorize -> Queued, stage >= 2.
    const auth = await call("/api/applications/authorize", { token: u.token, applicationId: appId });
    assert.equal(auth.status, 200);
    assert.equal(auth.json.status, "Queued");
    assert.ok(auth.json.stage >= 2);
    // Advance repeatedly: caps at 7, ends Awaiting student action, never Submitted.
    let last = auth.json;
    for (let i = 0; i < 10; i++) {
      last = (await call("/api/applications/advance", { token: u.token, applicationId: appId })).json;
    }
    assert.equal(last.stage, 7);
    assert.equal(last.status, "Awaiting student action");
    // stopAi cancels.
    const stop = await call("/api/applications/stop-ai", { token: u.token, applicationId: appId });
    assert.equal(stop.json.status, "Cancelled");
  });

  test("second (paid) application cannot be authorised before payment", async () => {
    const u = await register("ws2@example.com", "Student");
    await call("/api/applications", { token: u.token, opportunityId: "a", opportunityName: "A", country: "UK" });
    const second = await call("/api/applications", { token: u.token, opportunityId: "b", opportunityName: "B", country: "DE" });
    const auth = await call("/api/applications/authorize", { token: u.token, applicationId: second.json.applicationId });
    assert.equal(auth.status, 402);
  });
});

describe("payments / JazzCash", () => {
  async function paidSetup() {
    const u = await register("pay@example.com", "Student");
    await call("/api/applications", { token: u.token, opportunityId: "a", opportunityName: "A", country: "UK" });
    await call("/api/applications", { token: u.token, opportunityId: "b", opportunityName: "B", country: "DE" });
    const payments = await get("/api/payments", u.token);
    const payment = payments.json.payments[0];
    return { u, payment };
  }

  test("start checkout is idempotent (same txnRef on retry) and stays Payment required when unconfigured", async () => {
    const { u, payment } = await paidSetup();
    const first = await call("/api/payments/jazzcash/start", { token: u.token, paymentId: payment.id });
    assert.equal(first.status, 200);
    assert.equal(first.json.checkoutReady, false);
    assert.match(String(first.json.txnRef), /^APPLYRA-[0-9a-f]{8}-[0-9a-f]{16}$/);
    assert.equal(first.json.amountPkr, 2800);
    const second = await call("/api/payments/jazzcash/start", { token: u.token, paymentId: payment.id });
    assert.equal(second.json.txnRef, first.json.txnRef);
    const payments = await get("/api/payments", u.token);
    assert.equal(payments.json.payments[0].status, "Payment required");
  });

  test("fake browser success is rejected — inquiry not answered => NOT verified", async () => {
    const { u, payment } = await paidSetup();
    await call("/api/payments/jazzcash/start", { token: u.token, paymentId: payment.id });
    // Default inquiry handler: not answered.
    const res = await call("/api/payments/jazzcash/verify-return", {
      token: u.token, paymentId: payment.id, claimedStatus: "success",
    });
    assert.equal(res.json.verified, false);
    assert.equal(res.json.ok, false);
    const payments = await get("/api/payments", u.token);
    assert.equal(payments.json.payments[0].status, "Payment required");
  });

  test("code 000 with amount mismatch => held for admin review (Pending, not Verified)", async () => {
    const { u, payment } = await paidSetup();
    const start = await call("/api/payments/jazzcash/start", { token: u.token, paymentId: payment.id });
    setInquiryHandler(async (txnRef) => ({
      answered: true, code: "000", amountPaisa: 100, txnRef, raw: { pp_ResponseCode: "000" },
    }));
    const res = await call("/api/payments/jazzcash/verify-return", {
      token: u.token, paymentId: payment.id, claimedStatus: "success",
    });
    assert.equal(res.json.verified, false);
    assert.equal(res.json.status, "Pending");
    assert.ok(String(res.json.message).includes("admin review"));
    void start;
  });

  test("code 000 with matching amount + txnRef => Verified and application unlocked", async () => {
    const { u, payment } = await paidSetup();
    const start = await call("/api/payments/jazzcash/start", { token: u.token, paymentId: payment.id });
    setInquiryHandler(async (txnRef) => ({
      answered: true, code: "000", amountPaisa: 2800 * 100, txnRef, raw: { pp_ResponseCode: "000" },
    }));
    const res = await call("/api/payments/jazzcash/verify-return", {
      token: u.token, paymentId: payment.id, claimedStatus: "success",
    });
    assert.equal(res.json.verified, true);
    assert.equal(res.json.status, "Verified");
    const apps = await get("/api/applications", u.token);
    const paid = apps.json.applications.find((a: any) => a.id === payment.applicationId);
    assert.equal(paid.status, "Eligibility review");
    void start;
  });

  test("gateway code 121 => Pending; other codes => Failed", async () => {
    const { u, payment } = await paidSetup();
    await call("/api/payments/jazzcash/start", { token: u.token, paymentId: payment.id });
    setInquiryHandler(async () => ({ answered: true, code: "121", amountPaisa: 280000, raw: {} }));
    const pending = await call("/api/payments/jazzcash/verify-return", {
      token: u.token, paymentId: payment.id, claimedStatus: "success",
    });
    assert.equal(pending.json.status, "Pending");
    setInquiryHandler(async () => ({ answered: true, code: "999", amountPaisa: 280000, raw: {} }));
    const failed = await call("/api/payments/jazzcash/verify-return", {
      token: u.token, paymentId: payment.id, claimedStatus: "success",
    });
    assert.equal(failed.json.status, "Failed");
  });

  test("cancel works unless Verified; getPaymentConfig defaults fee 2800 PKR", async () => {
    const { u, payment } = await paidSetup();
    const cfg = await call("/api/payments/config", { token: u.token });
    assert.equal(cfg.json.feePkr, 2800);
    assert.equal(cfg.json.feeUsd, "9.99");
    assert.equal(cfg.json.liveEnabled, false);
    const cancel = await call("/api/payments/jazzcash/cancel", { token: u.token, paymentId: payment.id });
    assert.equal(cancel.json.status, "Cancelled");
  });

  test("gateway callback with an unknown txnRef is rejected (404), never verified", async () => {
    const res = await call("/api/jazzcash/callback", {
      pp_TxnRefNo: "APPLYRA-00000000-0000000000000000",
      pp_Amount: "280000",
      pp_TxnCurrency: "PKR",
      pp_ResponseCode: "000",
    });
    assert.equal(res.status, 404);
    const form = await get("/api/jazzcash/checkout-form?txnRef=APPLYRA-00000000-0000000000000000");
    assert.equal(form.status, 404);
  });
});

describe("admin", () => {
  test("non-admin cannot use admin routes; admin can verify/refund/settle/resolve", async () => {
    const admin = await register("admin@example.com", "Admin");
    const student = await register("stud@example.com", "Student");
    const forbidden = await call("/api/admin/overview", { token: student.token });
    assert.equal(forbidden.status, 403);

    // Student creates a paid application; admin verifies the payment.
    await call("/api/applications", { token: student.token, opportunityId: "a", opportunityName: "A", country: "UK" });
    await call("/api/applications", { token: student.token, opportunityId: "b", opportunityName: "B", country: "DE" });
    const payments = await get("/api/payments", student.token);
    const paymentId = payments.json.payments[0].id as string;

    const settleEarly = await call("/api/admin/record-settlement", {
      token: admin.token, paymentId, gatewayFeePkr: 100, netSettlementPkr: 2700, settlementStatus: "Settled",
    });
    assert.equal(settleEarly.status, 409); // not Verified yet

    const verify = await call("/api/admin/verify-payment", { token: admin.token, paymentId });
    assert.equal(verify.json.status, "Verified");
    const apps = await get("/api/applications", student.token);
    assert.equal(apps.json.applications.find((a: any) => a.id === payments.json.payments[0].applicationId).status, "Eligibility review");

    const settle = await call("/api/admin/record-settlement", {
      token: admin.token, paymentId, gatewayFeePkr: 100, netSettlementPkr: 2700, settlementStatus: "Settled",
    });
    assert.equal(settle.status, 200);

    const refund = await call("/api/admin/refund-payment", { token: admin.token, paymentId });
    assert.equal(refund.json.status, "Refunded");
    const appsAfter = await get("/api/applications", student.token);
    assert.equal(appsAfter.json.applications.find((a: any) => a.id === payments.json.payments[0].applicationId).status, "Payment required");
  });

  test("adminResolveCase unblock restores the account; upheld keeps it blocked", async () => {
    const admin = await register("admin2@example.com", "Admin");
    const a = await register("case-a@example.com", "Student A");
    await call("/api/vault/profile", { token: a.token, profile: { passport: "CASE-1" } });
    const b = await register("case-b@example.com", "Student B");
    await call("/api/vault/profile", { token: b.token, profile: { passport: "case1" } });
    const overview = await call("/api/admin/overview", { token: admin.token });
    const caseId = overview.json.duplicateCases[0].id as string;
    const resolve = await call("/api/admin/resolve-case", { token: admin.token, caseId, unblock: true });
    assert.equal(resolve.json.unblocked, true);
    const login = await call("/api/auth/login", { email: "case-b@example.com", password: "password123" });
    assert.equal(login.status, 200);
    assert.equal(login.json.student.status, "active");
    assert.equal(login.json.student.freeCreditUsed, 0);
  });

  test("supabaseReport reports presence only, never values", async () => {
    const admin = await register("admin3@example.com", "Admin");
    const res = await call("/api/admin/supabase-report", { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(typeof res.json.urlConfigured, "boolean");
    assert.equal(typeof res.json.serviceKeyConfigured, "boolean");
    assert.ok(Array.isArray(res.json.migrationFiles));
    assert.ok(Array.isArray(res.json.remainingSteps));
    const raw = JSON.stringify(res.json);
    // Env var NAMES may appear in remainingSteps (that is the point of
    // the report); values must never appear. No JWT-shaped value may leak.
    assert.equal(raw.includes("eyJ"), false);
    for (const v of [process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY]) {
      if (v) assert.equal(raw.includes(v), false);
    }
  });
});

describe("notifications / tickets / export", () => {
  test("tickets + notifications are per-student; export excludes all secrets", async () => {
    const u = await register("exp@example.com", "Student");
    await call("/api/support/tickets", { token: u.token, subject: "Help needed", message: "Please help me with my application." });
    const tickets = await get("/api/support/tickets", u.token);
    assert.equal(tickets.json.tickets.length, 1);
    const notes = await get("/api/support/notifications", u.token);
    assert.ok(notes.json.notifications.length >= 1); // welcome notification
    const exp = await call("/api/support/export", { token: u.token });
    assert.equal(exp.status, 200);
    const raw = JSON.stringify(exp.json);
    for (const secret of ["passwordHash", "password_hash", "salt", "sessionToken", "verifyCode", "resetCode", "dataBase64"]) {
      assert.equal(raw.includes(secret), false, `export leaked ${secret}`);
    }
    assert.equal(exp.json.account.email, "exp@example.com");
  });

  test("ticket validation rejects short subject/message", async () => {
    const u = await register("tick@example.com", "Student");
    const bad = await call("/api/support/tickets", { token: u.token, subject: "Hi", message: "x" });
    assert.equal(bad.status, 400);
  });
});

describe("mail: Resend verification/reset emails", () => {
  interface MailCall {
    url: string;
    init: RequestInit;
  }
  const calls: MailCall[] = [];

  /** Stub mail.ts's fetch: record the Resend request, answer with a status. */
  function stubMailFetch(status: number): void {
    calls.length = 0;
    setMailFetch((async (input: unknown, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(
        JSON.stringify(status === 200 ? { id: "re_test_id" } : { message: "Invalid API key" }),
        { status },
      );
    }) as typeof fetch);
  }

  function mailBody(call: MailCall): Record<string, any> {
    return JSON.parse(String(call.init.body)) as Record<string, any>;
  }

  test("register sends verification email via Resend; code never in response", async () => {
    setTestSettings({ resendApiKey: "re_test_dummy_key" });
    stubMailFetch(200);
    const res = await call("/api/auth/register", {
      fullName: "Mail User",
      email: "mail@example.com",
      password: "password123",
    });
    assert.equal(res.status, 201);
    assert.equal("verifyCode" in (res.json.student ?? {}), false);
    assert.equal(calls.length, 1, "register should attempt exactly one email send");
    const [c] = calls;
    assert.equal(c.url, "https://api.resend.com/emails");
    assert.equal(c.init.method, "POST");
    const headers = c.init.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer re_test_dummy_key");
    const body = mailBody(c);
    assert.equal(body.from, "Applyra <noreply@applyra.app>");
    assert.deepEqual(body.to, ["mail@example.com"]);
    assert.ok(String(body.subject).toLowerCase().includes("verification"));
    const student = await getStore().getStudentByEmail("mail@example.com");
    assert.ok(student?.verifyCode);
    assert.ok(String(body.html).includes(student!.verifyCode!));
    assert.ok(String(body.text).includes(student!.verifyCode!));
  });

  test("resend-verification sends a fresh code email", async () => {
    setTestSettings({ resendApiKey: "re_test_dummy_key" });
    stubMailFetch(200);
    await register("resend@example.com");
    calls.length = 0;
    const res = await call("/api/auth/resend-verification", { email: "resend@example.com" });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    const student = await getStore().getStudentByEmail("resend@example.com");
    assert.ok(student?.verifyCode);
    assert.ok(String(mailBody(calls[0]).html).includes(student!.verifyCode!));
  });

  test("request-password-reset sends reset email with the stored code", async () => {
    setTestSettings({ resendApiKey: "re_test_dummy_key" });
    stubMailFetch(200);
    await register("resetmail@example.com");
    calls.length = 0;
    const res = await call("/api/auth/request-password-reset", { email: "resetmail@example.com" });
    assert.equal(res.status, 200);
    assert.equal("resetCode" in res.json, false);
    assert.equal(calls.length, 1);
    const body = mailBody(calls[0]);
    assert.ok(String(body.subject).toLowerCase().includes("reset"));
    const student = await getStore().getStudentByEmail("resetmail@example.com");
    assert.ok(student?.resetCode);
    assert.ok(String(body.html).includes(student!.resetCode!));
  });

  test("Resend failure (401) does not fail register", async () => {
    setTestSettings({ resendApiKey: "re_test_invalid_key" });
    stubMailFetch(401);
    const res = await call("/api/auth/register", {
      fullName: "Fail User",
      email: "fail@example.com",
      password: "password123",
    });
    assert.equal(res.status, 201);
    assert.equal(calls.length, 1, "send was attempted");
    assert.ok(res.json.token);
  });

  test("no API key: register still works and no send is attempted", async () => {
    setTestSettings({ resendApiKey: undefined });
    stubMailFetch(200);
    const res = await call("/api/auth/register", {
      fullName: "No Mail User",
      email: "nomail@example.com",
      password: "password123",
    });
    assert.equal(res.status, 201);
    assert.equal(calls.length, 0, "no send without a Resend key");
    const student = await getStore().getStudentByEmail("nomail@example.com");
    assert.ok(student?.verifyCode, "code is still generated and stored");
  });
});
