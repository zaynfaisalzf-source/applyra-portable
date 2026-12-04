/**
 * Notifications / Support / Export routes — 4 actions: listNotifications,
 * createTicket, listTickets, exportData.
 *
 * exportData returns account + profile + documents (docType, fileName,
 * status, sha256 only) + applications + payments. It NEVER includes
 * document bytes, passwords, password hashes, salts, session tokens, or
 * verification/reset codes.
 */
import { Router, type Request, type Response } from "express";
import { asyncHandler, authenticate } from "../errors";
import { getStore } from "../store";
import { publicStudent } from "../store/types";
import { createTicketSchema, parseBody, tokenOnlySchema } from "../validation";

export const supportRouter = Router();

supportRouter.get(
  "/notifications",
  asyncHandler(async (req: Request, res: Response) => {
    const student = await authenticate(req);
    const store = getStore();
    const notifications = await store.listNotifications(student.id, 50);
    res.json({ notifications });
  }),
);

supportRouter.post(
  "/tickets",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(createTicketSchema, req.body);
    const store = getStore();
    const student = await authenticate(req);
    const ticket = await store.createTicket({
      studentId: student.id,
      subject: body.subject,
      message: body.message,
      status: "Open",
    });
    res.status(201).json({ ok: true, ticketId: ticket.id });
  }),
);

supportRouter.get(
  "/tickets",
  asyncHandler(async (req: Request, res: Response) => {
    const student = await authenticate(req);
    const store = getStore();
    const tickets = await store.listTickets(student.id);
    res.json({ tickets });
  }),
);

supportRouter.post(
  "/export",
  asyncHandler(async (req: Request, res: Response) => {
    parseBody(tokenOnlySchema, req.body);
    const student = await authenticate(req);
    const store = getStore();
    const profile = await store.getProfile(student.id);
    const documents = await store.listDocuments(student.id);
    const applications = await store.listApplications(student.id);
    const payments = await store.listPayments(student.id);
    res.json({
      exportedAt: new Date().toISOString(),
      account: publicStudent(student),
      profile: profile
        ? {
            dob: profile.dob,
            nationality: profile.nationality,
            countryResidence: profile.countryResidence,
            phone: profile.phone,
            cnic: profile.cnic,
            passport: profile.passport,
            address: profile.address,
            currentUniversity: profile.currentUniversity,
            degree: profile.degree,
            major: profile.major,
            semester: profile.semester,
            cgpa: profile.cgpa,
            graduationYear: profile.graduationYear,
            achievements: profile.achievements,
            languageTest: profile.languageTest,
            languageScore: profile.languageScore,
            incomeRange: profile.incomeRange,
            sponsor: profile.sponsor,
            updatedAt: profile.updatedAt,
          }
        : null,
      documents: documents.map((d) => ({
        docType: d.docType,
        fileName: d.fileName,
        status: d.status,
        sha256: d.sha256,
      })),
      applications: applications.map((a) => ({
        id: a.id,
        opportunityId: a.opportunityId,
        opportunityName: a.opportunityName,
        country: a.country,
        status: a.status,
        stage: a.stage,
        usesFreeCredit: a.usesFreeCredit,
        createdAt: a.createdAt,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        applicationId: p.applicationId,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        provider: p.provider,
        createdAt: p.createdAt,
      })),
    });
  }),
);
