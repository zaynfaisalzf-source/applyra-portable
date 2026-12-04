/**
 * Auth routes — 8 actions ported from applyra-2 defineAction handlers:
 * register, verifyEmail, resendVerification, login, logout,
 * requestPasswordReset, resetPassword, getSession.
 *
 * Differences from the original (deliberate fixes, see ENDPOINTS.md):
 * - bcrypt instead of SHA-256(salt:password), with transparent migration
 *   of legacy hashes on login.
 * - Sessions expire (30 days by default); applyra-2 sessions never did.
 * - Verification/reset codes are stored but NEVER returned in responses.
 * - Mail transport: verification and reset codes are emailed via Resend
 *   (src/mail.ts, RESEND_API_KEY). If no key is configured the send is
 *   skipped and logged, but auth still works exactly as before — the
 *   endpoints never fail because an email could not be sent, and the
 *   code is never returned in a response.
 */
import { Router, type Request, type Response } from "express";
import {
  hashPassword,
  newSessionExpiry,
  newSessionToken,
  newSixDigitCode,
  verifyPassword,
} from "../auth";
import { ApiError, asyncHandler, authenticate } from "../errors";
import { sendPasswordResetEmail, sendVerificationEmail } from "../mail";
import { getStore } from "../store";
import { publicStudent } from "../store/types";
import {
  emailOnlySchema,
  loginSchema,
  parseBody,
  registerSchema,
  resetPasswordSchema,
  tokenOnlySchema,
  verifyEmailSchema,
} from "../validation";

export const authRouter = Router();

authRouter.post(
  "/register",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(registerSchema, req.body);
    const store = getStore();
    const existing = await store.getStudentByEmail(body.email);
    if (existing) throw new ApiError(409, "email_taken", "An account with this email already exists");
    const isFirstAccount = (await store.countStudents()) === 0;
    const { hash, salt } = await hashPassword(body.password);
    const token = newSessionToken();
    const verifyCode = newSixDigitCode();
    const student = await store.createStudent({
      email: body.email,
      fullName: body.fullName,
      passwordHash: hash,
      salt,
      role: isFirstAccount ? "admin" : "student",
      status: "active",
      freeCreditUsed: 0,
      emailVerified: 0,
      verifyCode,
      resetCode: null,
      sessionToken: token,
      sessionExpiresAt: newSessionExpiry(),
    });
    await store.createEmptyProfile(student.id);
    await store.createNotification(
      student.id,
      "Welcome to Applyra",
      "Your account was created. Verify your email to unlock your dashboard.",
    );
    // Email the verification code. sendVerificationEmail never throws
    // and never fails the request — without a Resend key (or on a send
    // failure) it logs and returns false; the code stays stored
    // server-side and is NEVER returned in the response.
    await sendVerificationEmail(body.email, verifyCode);
    res.status(201).json({ token, student: publicStudent(student) });
  }),
);

authRouter.post(
  "/verify-email",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(verifyEmailSchema, req.body);
    const store = getStore();
    const student = await store.getStudentByEmail(body.email);
    if (!student || !student.verifyCode || student.verifyCode !== body.code) {
      throw new ApiError(400, "invalid_code", "Invalid verification code");
    }
    // A correct code proves ownership of the email, so issue a fresh
    // session here too: the client expects `{ token, student }` (a
    // verified user lands on the dashboard, logged in). Previously this
    // returned `{ ok: true, student }` with no token, so the client stored
    // `undefined` as the session token and the user was bounced back to
    // the login screen right after verifying.
    const token = newSessionToken();
    const updated = await store.updateStudent(student.id, {
      emailVerified: 1,
      verifyCode: null,
      sessionToken: token,
      sessionExpiresAt: newSessionExpiry(),
    });
    const current = updated ?? student;
    res.json({ token, student: publicStudent(current) });
  }),
);

authRouter.post(
  "/resend-verification",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(emailOnlySchema, req.body);
    const store = getStore();
    const student = await store.getStudentByEmail(body.email);
    // Always { ok: true } — never reveal whether the email exists.
    if (student && !student.emailVerified) {
      const verifyCode = newSixDigitCode();
      await store.updateStudent(student.id, { verifyCode });
      // Send is best-effort: never throws, never fails this endpoint.
      await sendVerificationEmail(body.email, verifyCode);
    }
    res.json({ ok: true });
  }),
);

authRouter.post(
  "/login",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(loginSchema, req.body);
    const store = getStore();
    const student = await store.getStudentByEmail(body.email);
    if (!student) throw new ApiError(401, "invalid_credentials", "Invalid email or password");
    if (student.status === "blocked") {
      throw new ApiError(403, "account_blocked", "This account is blocked — contact support");
    }
    const check = await verifyPassword(student, body.password);
    if (!check.ok) throw new ApiError(401, "invalid_credentials", "Invalid email or password");
    const patch: Record<string, unknown> = {
      sessionToken: newSessionToken(),
      sessionExpiresAt: newSessionExpiry(),
    };
    if (check.needsRehash) {
      // Transparent migration: legacy SHA-256 hash -> bcrypt.
      const { hash, salt } = await hashPassword(body.password);
      patch.passwordHash = hash;
      patch.salt = salt;
    }
    const updated = await store.updateStudent(student.id, patch as never);
    const current = updated ?? student;
    res.json({ token: current.sessionToken, student: publicStudent(current) });
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(tokenOnlySchema, req.body);
    const store = getStore();
    const student = await store.getStudentBySessionToken(body.token);
    if (student) {
      await store.updateStudent(student.id, { sessionToken: null, sessionExpiresAt: null });
    }
    res.json({ ok: true });
  }),
);

authRouter.post(
  "/request-password-reset",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(emailOnlySchema, req.body);
    const store = getStore();
    const student = await store.getStudentByEmail(body.email);
    // Always { ok: true } — never reveal whether the email exists.
    if (student) {
      const resetCode = newSixDigitCode();
      await store.updateStudent(student.id, { resetCode });
      // Send is best-effort: never throws, never fails this endpoint.
      await sendPasswordResetEmail(body.email, resetCode);
    }
    res.json({ ok: true });
  }),
);

authRouter.post(
  "/reset-password",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(resetPasswordSchema, req.body);
    const store = getStore();
    const student = await store.getStudentByEmail(body.email);
    if (!student || !student.resetCode || student.resetCode !== body.code) {
      throw new ApiError(400, "invalid_code", "Invalid reset code");
    }
    const { hash, salt } = await hashPassword(body.newPassword);
    await store.updateStudent(student.id, {
      passwordHash: hash,
      salt,
      resetCode: null,
      sessionToken: null,
      sessionExpiresAt: null,
    });
    res.json({ ok: true });
  }),
);

authRouter.post(
  "/session",
  asyncHandler(async (req: Request, res: Response) => {
    const student = await authenticate(req);
    const store = getStore();
    const profile = await store.getProfile(student.id);
    const documents = await store.listDocuments(student.id);
    const applications = await store.listApplications(student.id);
    const payments = await store.listPayments(student.id);
    const notifications = await store.listNotifications(student.id, 50);
    res.json({
      student: publicStudent(student),
      profile: profile ?? null,
      counts: {
        documents: documents.length,
        verifiedDocuments: documents.filter((d) => d.status === "Verified").length,
        applications: applications.length,
        submitted: applications.filter((a) => a.status === "Submitted").length,
        inProgress: applications.filter((a) =>
          ["Eligibility review", "Queued", "Awaiting student action", "Payment required"].includes(a.status),
        ).length,
        pendingPayments: payments.filter((p) => ["Payment required", "Pending"].includes(p.status)).length,
        notifications: notifications.length,
      },
    });
  }),
);
