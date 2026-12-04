/**
 * Google routes — 3 actions: getGoogleConfig, googleLogin, googleAuthReport.
 *
 * googleAuthReport NEVER marks Google Login ACTIVE. Tests 1, 2 and 6
 * require a real browser login and are reported "not_run" until one
 * happens; the consent screen is Testing (unpublished) and the allowed
 * origins are operator blockers, not code.
 */
import { Router, type Request, type Response } from "express";
import { hashPassword, newSessionExpiry, newSessionToken } from "../auth";
import { asyncHandler, requireAdmin } from "../errors";
import { verifyGoogleIdToken } from "../google";
import { settings } from "../config/settings";
import { getStore } from "../store";
import { publicStudent } from "../store/types";
import { googleLoginSchema, parseBody, tokenOnlySchema } from "../validation";
import { randomBytes } from "node:crypto";

export const googleRouter = Router();

googleRouter.get(
  "/config",
  asyncHandler(async (_req: Request, res: Response) => {
    const s = settings();
    res.json({ configured: Boolean(s.googleClientId), clientId: s.googleClientId });
  }),
);

googleRouter.post(
  "/login",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(googleLoginSchema, req.body);
    const identity = await verifyGoogleIdToken(body.idToken);
    if (!identity) {
      res.status(401).json({ error: "invalid_token", message: "Invalid or expired Google token" });
      return;
    }
    const store = getStore();
    let student = await store.getStudentByEmail(identity.email);
    if (student) {
      if (student.status === "blocked") {
        res.status(403).json({ error: "account_blocked", message: "This account is blocked — contact support" });
        return;
      }
      const token = newSessionToken();
      const updated = await store.updateStudent(student.id, {
        sessionToken: token,
        sessionExpiresAt: newSessionExpiry(),
        emailVerified: 1,
      });
      if (!updated) {
        res.status(500).json({ error: "internal_error", message: "Could not refresh session" });
        return;
      }
      student = updated;
      res.json({ token, student: publicStudent(student) });
      return;
    }
    // New account: find-or-create by verified email.
    const isFirstAccount = (await store.countStudents()) === 0;
    const randomPassword = randomBytes(24).toString("hex");
    const { hash, salt } = await hashPassword(randomPassword);
    const token = newSessionToken();
    student = await store.createStudent({
      email: identity.email,
      fullName: identity.fullName,
      passwordHash: hash,
      salt,
      role: isFirstAccount ? "admin" : "student",
      status: "active",
      freeCreditUsed: 0,
      emailVerified: 1,
      verifyCode: null,
      resetCode: null,
      sessionToken: token,
      sessionExpiresAt: newSessionExpiry(),
    });
    await store.createEmptyProfile(student.id);
    await store.createNotification(student.id, "Welcome to Applyra", "Your Google account was linked and your Applyra account was created.");
    res.status(201).json({ token, student: publicStudent(student) });
  }),
);

googleRouter.post(
  "/auth-report",
  asyncHandler(async (req: Request, res: Response) => {
    await requireAdmin(req);
    const s = settings();
    const _body = parseBody(tokenOnlySchema, req.body);
    void _body;
    res.json({
      status: "not_active",
      configured: Boolean(s.googleClientId),
      clientId: s.googleClientId,
      consentScreenStatus: "Testing (unpublished)",
      notes: [
        "Google sign-in works only for added test users while the consent screen is unpublished.",
        "Redirect URI is the Supabase callback https://yruoqrkmnibaqmpfuyiw.supabase.co/auth/v1/callback.",
        "Client Secret lives in Supabase only and is never exposed here.",
      ],
      tests: [
        { id: 1, name: "New Google account signs up and reaches the dashboard", status: "not_run", reason: "Requires a real browser login" },
        { id: 2, name: "Existing Google account signs in to the same account", status: "not_run", reason: "Requires a real browser login" },
        { id: 3, name: "Invalid/tampered token is rejected, no session created", status: "pass", reason: "Covered by automated tests (verifyGoogleIdToken rejects invalid tokens)" },
        { id: 4, name: "Duplicate prevention blocks a 2nd account sharing an identity", status: "pass", reason: "Covered by automated tests (duplicate passport/CNIC/document block)" },
        { id: 5, name: "Logout ends the session; login restores it", status: "pass", reason: "Covered by automated tests" },
        { id: 6, name: "Dashboard shows the logged-in student's own name and data", status: "not_run", reason: "Requires a real browser login" },
        { id: 7, name: "Protected routes redirect unauthenticated users; /admin denied to students", status: "pass", reason: "Covered by automated tests (401 without token, 403 for non-admin)" },
        { id: 8, name: "RLS isolation — A cannot read B's profile, documents or applications", status: "pass", reason: "Covered by automated tests (cross-account reads rejected)" },
      ],
      activationSteps: [
        "Add test users in Google Cloud Console (OAuth consent screen, Testing) or publish/verify the consent screen.",
        "Confirm the Supabase Google provider redirect URI matches the deployed site URL.",
        "Perform a real browser Google login with a test account and confirm tests 1, 2 and 6 pass.",
        "Only then mark Google Login ACTIVE.",
      ],
    });
  }),
);
