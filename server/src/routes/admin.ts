/**
 * Admin routes — 6 actions (the brief labels this section "(7)" but
 * names only these six; see ENDPOINTS.md for the count reconciliation):
 * adminOverview, adminVerifyPayment, adminRecordSettlement,
 * adminRefundPayment, adminResolveCase, supabaseReport.
 *
 * All require role == 'admin'. The first-ever registered account gets
 * role admin; the Super Admin is Bilal Faisal (zaynfaisalzf@gmail.com).
 *
 * supabaseReport reports ENVIRONMENT PRESENCE ONLY — never values.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { Router, type Request, type Response } from "express";
import { ApiError, asyncHandler, requireAdmin } from "../errors";
import { settings, supabaseConfigured } from "../config/settings";
import { getStore } from "../store";
import { publicStudent } from "../store/types";
import {
  adminRecordSettlementSchema,
  adminRefundPaymentSchema,
  adminResolveCaseSchema,
  adminVerifyPaymentSchema,
  parseBody,
  tokenOnlySchema,
} from "../validation";

export const adminRouter = Router();

adminRouter.post(
  "/overview",
  asyncHandler(async (req: Request, res: Response) => {
    parseBody(tokenOnlySchema, req.body);
    await requireAdmin(req);
    const store = getStore();
    const students = await store.listAllStudents();
    const cases = await store.listDuplicateCases();
    const payments = await store.listAllPayments();
    const tickets = await store.listAllTickets();
    res.json({
      students: students.map((s) => publicStudent(s)),
      duplicateCases: cases,
      payments: payments.map((p) => ({
        id: p.id,
        studentId: p.studentId,
        applicationId: p.applicationId,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        provider: p.provider,
        txnRef: p.txnRef,
        amountPkr: p.amountPkr,
        gatewayStatus: p.gatewayStatus,
        settlementStatus: p.settlementStatus,
        createdAt: p.createdAt,
      })),
      // Tickets: metadata only — no message bodies in the overview.
      tickets: tickets.map((t) => ({
        id: t.id,
        studentId: t.studentId,
        subject: t.subject,
        status: t.status,
        createdAt: t.createdAt,
      })),
    });
  }),
);

adminRouter.post(
  "/verify-payment",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(adminVerifyPaymentSchema, req.body);
    await requireAdmin(req);
    const store = getStore();
    const payment = await store.getPayment(body.paymentId);
    if (!payment) throw new ApiError(404, "not_found", "Payment not found");
    await store.updatePayment(payment.id, { status: "Verified", gatewayStatus: "Verified manually by admin" });
    await store.addPaymentEvent(payment.id, "verified", { by: "admin", manual: true });
    const app = await store.getApplication(payment.applicationId);
    if (app && app.status === "Payment required") {
      await store.updateApplication(app.id, { status: "Eligibility review" });
    }
    res.json({ ok: true, status: "Verified" });
  }),
);

adminRouter.post(
  "/record-settlement",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(adminRecordSettlementSchema, req.body);
    await requireAdmin(req);
    const store = getStore();
    const payment = await store.getPayment(body.paymentId);
    if (!payment) throw new ApiError(404, "not_found", "Payment not found");
    if (payment.status !== "Verified") {
      throw new ApiError(409, "not_verified", "Settlement can only be recorded for a Verified payment");
    }
    // Figures must come from real JazzCash settlement reports only.
    const updated = await store.updatePayment(payment.id, {
      gatewayFeePkr: body.gatewayFeePkr,
      netSettlementPkr: body.netSettlementPkr,
      settlementStatus: body.settlementStatus,
    });
    await store.addPaymentEvent(payment.id, "settlement_recorded", {
      gatewayFeePkr: body.gatewayFeePkr,
      netSettlementPkr: body.netSettlementPkr,
      settlementStatus: body.settlementStatus,
    });
    res.json({ ok: true, settlementStatus: updated?.settlementStatus });
  }),
);

adminRouter.post(
  "/refund-payment",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(adminRefundPaymentSchema, req.body);
    await requireAdmin(req);
    const store = getStore();
    const payment = await store.getPayment(body.paymentId);
    if (!payment) throw new ApiError(404, "not_found", "Payment not found");
    if (payment.status !== "Verified") {
      throw new ApiError(409, "not_verified", "Only a Verified payment can be refunded");
    }
    await store.updatePayment(payment.id, { status: "Refunded", gatewayStatus: "Refunded by admin" });
    await store.addPaymentEvent(payment.id, "refunded", { by: "admin" });
    const app = await store.getApplication(payment.applicationId);
    if (app) {
      await store.updateApplication(app.id, { status: "Payment required" });
    }
    res.json({ ok: true, status: "Refunded" });
  }),
);

adminRouter.post(
  "/resolve-case",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(adminResolveCaseSchema, req.body);
    const admin = await requireAdmin(req);
    const store = getStore();
    const duplicateCase = await store.getDuplicateCase(body.caseId);
    if (!duplicateCase) throw new ApiError(404, "not_found", "Duplicate case not found");
    await store.updateDuplicateCase(duplicateCase.id, { status: "Resolved" });
    if (body.unblock) {
      // Account restored: active again, free credit reset to unused.
      await store.updateStudent(duplicateCase.studentId, { status: "active", freeCreditUsed: 0 });
      await store.addUserAuthorization({
        studentId: duplicateCase.studentId,
        status: "active",
        reason: "duplicate_case_resolved_unblocked",
        duplicateOfStudentId: duplicateCase.duplicateOfStudentId,
        reviewedBy: admin.email,
      });
      await store.createNotification(
        duplicateCase.studentId,
        "Account restored",
        "Your duplicate case was reviewed by the Super Admin and your account has been restored.",
      );
    } else {
      await store.addUserAuthorization({
        studentId: duplicateCase.studentId,
        status: "blocked_duplicate",
        reason: "duplicate_case_resolved_block_upheld",
        duplicateOfStudentId: duplicateCase.duplicateOfStudentId,
        reviewedBy: admin.email,
      });
    }
    res.json({ ok: true, status: "Resolved", unblocked: body.unblock });
  }),
);

adminRouter.post(
  "/supabase-report",
  asyncHandler(async (req: Request, res: Response) => {
    parseBody(tokenOnlySchema, req.body);
    await requireAdmin(req);
    const s = settings();
    // Env presence only — never values.
    const migrationDir = path.resolve(__dirname, "../../../supabase/migrations");
    let migrationFiles: string[] = [];
    try {
      migrationFiles = (await readdir(migrationDir)).filter((f) => f.endsWith(".sql")).sort();
    } catch {
      migrationFiles = [];
    }
    const remainingSteps: string[] = [];
    if (!s.supabaseUrl) remainingSteps.push("Set SUPABASE_URL in the hosting dashboard.");
    if (!s.supabaseAnonKey) remainingSteps.push("Set SUPABASE_ANON_KEY in the hosting dashboard.");
    if (!s.supabaseServiceRoleKey) remainingSteps.push("Set SUPABASE_SERVICE_ROLE_KEY (server-only) in the hosting dashboard.");
    if (migrationFiles.length === 0) remainingSteps.push("No migration files found under supabase/migrations — check the repo layout.");
    else remainingSteps.push("Apply the migration files to the Supabase project (SQL editor or supabase db push) and verify RLS is enabled.");
    remainingSteps.push("Create the private Storage bucket 'student-documents' with owner-only storage policies.");
    remainingSteps.push("Confirm the Google provider and email provider are enabled in Supabase Auth.");
    res.json({
      connected: supabaseConfigured(s),
      urlConfigured: Boolean(s.supabaseUrl),
      anonKeyConfigured: Boolean(s.supabaseAnonKey),
      serviceKeyConfigured: Boolean(s.supabaseServiceRoleKey),
      migrationFiles,
      remainingSteps,
    });
  }),
);
