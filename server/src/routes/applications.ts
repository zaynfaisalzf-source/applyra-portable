/**
 * Eligibility / Applications / Workspace routes — 6 actions:
 * checkEligibility, createApplication, listApplications,
 * authorizeApplication, advanceWorkspace, stopAi.
 *
 * DELIBERATE FIX: the degree-matching logic in applyra-2 had a
 * suspected operator-precedence quirk. It is written here with explicit
 * parentheses and covered by a dedicated test:
 *   degreeLevels.length === 0 ||
 *   (profile.degree != null &&
 *     degreeLevels.some(level => profile.degree.toLowerCase().includes(level.toLowerCase())))
 *
 * STAGE RECONCILIATION: the client lists a 10-stage workspace, but the
 * server caps at stage 7 and never marks an application Submitted
 * (advanceWorkspace stops at 7 = "Awaiting student action"). Stages 8-10
 * (submission) do not exist server-side; see ENDPOINTS.md. Do not fake
 * stage 8-10 submissions.
 */
import { Router, type Request, type Response } from "express";
import { ApiError, asyncHandler, authenticate, requireActiveStudent } from "../errors";
import { getStore } from "../store";
import {
  applicationIdSchema,
  checkEligibilitySchema,
  createApplicationSchema,
  parseBody,
} from "../validation";

export const applicationsRouter = Router();

const MAX_STAGE = 7;

interface EligibilityCheck {
  name: string;
  passed: boolean;
  missing: boolean;
  detail: string;
}

applicationsRouter.post(
  "/check-eligibility",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(checkEligibilitySchema, req.body);
    const student = await authenticate(req);
    const store = getStore();
    const profile = await store.getProfile(student.id);
    const documents = await store.listDocuments(student.id);
    const checks: EligibilityCheck[] = [];

    // CGPA check
    if (body.minCgpa === null || body.minCgpa === undefined) {
      checks.push({ name: "cgpa", passed: true, missing: false, detail: "No minimum CGPA required" });
    } else if (!profile?.cgpa) {
      checks.push({ name: "cgpa", passed: false, missing: true, detail: "CGPA not provided in profile" });
    } else {
      const cgpa = parseFloat(profile.cgpa);
      if (Number.isNaN(cgpa)) {
        checks.push({ name: "cgpa", passed: false, missing: true, detail: "CGPA in profile is not a number" });
      } else if (cgpa >= body.minCgpa) {
        checks.push({ name: "cgpa", passed: true, missing: false, detail: `CGPA ${cgpa} meets minimum ${body.minCgpa}` });
      } else {
        checks.push({ name: "cgpa", passed: false, missing: false, detail: `CGPA ${cgpa} is below minimum ${body.minCgpa}` });
      }
    }

    // Degree-level check — parenthesised explicitly (see header comment).
    const degreeOk =
      body.degreeLevels.length === 0 ||
      (profile?.degree != null &&
        profile.degree.trim() !== "" &&
        body.degreeLevels.some((level) => profile.degree!.toLowerCase().includes(level.toLowerCase())));
    if (body.degreeLevels.length === 0) {
      checks.push({ name: "degree", passed: true, missing: false, detail: "No degree level required" });
    } else if (!profile?.degree) {
      checks.push({ name: "degree", passed: false, missing: true, detail: "Degree not provided in profile" });
    } else if (degreeOk) {
      checks.push({ name: "degree", passed: true, missing: false, detail: `Degree "${profile.degree}" matches one of: ${body.degreeLevels.join(", ")}` });
    } else {
      checks.push({ name: "degree", passed: false, missing: false, detail: `Degree "${profile.degree}" does not match any of: ${body.degreeLevels.join(", ")}` });
    }

    // Required documents must exist with status Verified.
    for (const docType of body.requiredDocTypes) {
      const found = documents.find(
        (d) => d.docType.toLowerCase() === docType.toLowerCase() && d.status === "Verified",
      );
      checks.push(
        found
          ? { name: `document:${docType}`, passed: true, missing: false, detail: `Verified ${docType} on file` }
          : { name: `document:${docType}`, passed: false, missing: true, detail: `No verified ${docType} in the vault` },
      );
    }

    // Language check
    if (!body.languageRequired) {
      checks.push({ name: "language", passed: true, missing: false, detail: "No language proof required" });
    } else if (!profile?.languageTest || profile.languageTest.toLowerCase() === "none") {
      checks.push({ name: "language", passed: false, missing: true, detail: "No language test recorded in profile" });
    } else {
      checks.push({ name: "language", passed: true, missing: false, detail: `Language test: ${profile.languageTest}` });
    }

    const hardFail = checks.some((c) => !c.passed && !c.missing);
    const missingInfo = checks.some((c) => !c.passed && c.missing);
    const verdict = hardFail ? "Not eligible" : missingInfo ? "Missing information" : "Eligible";
    res.json({ verdict, checks, opportunityName: body.opportunityName });
  }),
);

applicationsRouter.post(
  "/",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(createApplicationSchema, req.body);
    const store = getStore();
    const student = await requireActiveStudent(req);
    const duplicate = await store.findActiveApplication(student.id, body.opportunityId);
    if (duplicate) {
      throw new ApiError(409, "duplicate_application", "An active application already exists for this opportunity");
    }
    const usesFreeCredit = student.freeCreditUsed === 0;
    const application = await store.createApplication({
      studentId: student.id,
      opportunityId: body.opportunityId,
      opportunityName: body.opportunityName,
      country: body.country,
      status: usesFreeCredit ? "Eligibility review" : "Payment required",
      stage: 0,
      usesFreeCredit,
      authorizedAt: null,
    });
    if (usesFreeCredit) {
      await store.updateStudent(student.id, { freeCreditUsed: 1 });
    } else {
      // One payment per application (UNIQUE application_id in the DB).
      await store.createPayment({
        studentId: student.id,
        applicationId: application.id,
        amount: "9.99",
        currency: "USD",
        status: "Payment required",
        provider: "manual",
        txnRef: null,
        amountPkr: null,
        gatewayStatus: "Not started",
        gatewayFeePkr: null,
        netSettlementPkr: null,
        settlementStatus: "Not started",
      });
    }
    res.status(201).json({
      applicationId: application.id,
      usesFreeCredit,
      status: application.status,
    });
  }),
);

applicationsRouter.get(
  "/",
  asyncHandler(async (req: Request, res: Response) => {
    const student = await authenticate(req);
    const store = getStore();
    const apps = await store.listApplications(student.id);
    res.json({
      applications: apps.map((a) => ({
        id: a.id,
        opportunityId: a.opportunityId,
        opportunityName: a.opportunityName,
        country: a.country,
        status: a.status,
        stage: a.stage,
        usesFreeCredit: a.usesFreeCredit,
        authorizedAt: a.authorizedAt,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      })),
    });
  }),
);

applicationsRouter.post(
  "/authorize",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(applicationIdSchema, req.body);
    const store = getStore();
    const student = await requireActiveStudent(req);
    const app = await store.getApplication(body.applicationId);
    if (!app || app.studentId !== student.id) throw new ApiError(404, "not_found", "Application not found");
    if (app.status === "Payment required") {
      throw new ApiError(402, "payment_required", "Payment is required before this application can be authorised");
    }
    if (app.status === "Cancelled") throw new ApiError(409, "cancelled", "Application is cancelled");
    const updated = await store.updateApplication(app.id, {
      status: "Queued",
      stage: Math.max(app.stage, 2),
      authorizedAt: new Date().toISOString(),
    });
    res.json({ ok: true, status: updated?.status, stage: updated?.stage });
  }),
);

applicationsRouter.post(
  "/advance",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(applicationIdSchema, req.body);
    const store = getStore();
    const student = await requireActiveStudent(req);
    const app = await store.getApplication(body.applicationId);
    if (!app || app.studentId !== student.id) throw new ApiError(404, "not_found", "Application not found");
    if (["Cancelled", "Payment required", "Draft", "Eligibility review"].includes(app.status)) {
      throw new ApiError(409, "cannot_advance", `Application in status "${app.status}" cannot advance`);
    }
    const nextStage = Math.min(app.stage + 1, MAX_STAGE);
    const patch: { stage: number; status?: "Awaiting student action" } = { stage: nextStage };
    if (nextStage === MAX_STAGE) patch.status = "Awaiting student action";
    const updated = await store.updateApplication(app.id, patch);
    if (nextStage === MAX_STAGE) {
      await store.createNotification(
        student.id,
        "Application ready for your action",
        `"${app.opportunityName}" has reached the final workspace stage and is awaiting your action.`,
      );
    }
    res.json({ stage: updated?.stage ?? nextStage, status: updated?.status ?? app.status });
  }),
);

applicationsRouter.post(
  "/stop-ai",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(applicationIdSchema, req.body);
    const store = getStore();
    const student = await requireActiveStudent(req);
    const app = await store.getApplication(body.applicationId);
    if (!app || app.studentId !== student.id) throw new ApiError(404, "not_found", "Application not found");
    const updated = await store.updateApplication(app.id, { status: "Cancelled" });
    res.json({ ok: true, status: updated?.status ?? "Cancelled" });
  }),
);
