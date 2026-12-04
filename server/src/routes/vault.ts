/**
 * Profile / Vault routes — 4 ported actions (saveProfile, uploadDocument,
 * listDocuments, deleteDocument) PLUS the new GET /documents/:id/download
 * (signed URL, short expiry, own-only) which did not exist in applyra-2.
 *
 * Duplicate rule (unchanged): identityKey = normId(passport) ||
 * normId(cnic). A match on another account blocks THIS account in full
 * (status=blocked, freeCreditUsed=1, session killed, duplicate_cases
 * row, notification). Same for a byte-identical document (SHA-256) in
 * another account, except Sponsor letter / Bank statement / Income
 * certificate / Financial support document, which are legitimately
 * shared within a family.
 */
import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { normId, sha256Hex } from "../auth";
import { ApiError, asyncHandler, authenticate, blockForDuplicate, requireActiveStudent } from "../errors";
import { getStore } from "../store";
import { MemoryStore } from "../store/memory";
import { PROFILE_FIELDS } from "../store/types";
import { parseBody, saveProfileSchema, uploadDocumentSchema } from "../validation";

export const vaultRouter = Router();

/** Doc types that may legitimately be byte-identical across accounts. */
const SHARED_DOC_TYPES = new Set([
  "sponsor letter",
  "bank statement",
  "income certificate",
  "financial support document",
]);

const MAX_DOCUMENT_BYTES = 5_500_000;

vaultRouter.post(
  "/profile",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(saveProfileSchema, req.body);
    const store = getStore();
    const student = await requireActiveStudent(req);
    const incoming = body.profile;
    const patch: Record<string, unknown> = {};
    for (const field of PROFILE_FIELDS) {
      if (incoming[field] !== undefined) patch[field] = incoming[field];
    }
    const passport = (patch.passport as string | null | undefined) ?? null;
    const cnic = (patch.cnic as string | null | undefined) ?? null;
    const existing = await store.getProfile(student.id);
    const effectivePassport = passport !== null && passport !== undefined ? passport : (existing?.passport ?? null);
    const effectiveCnic = cnic !== null && cnic !== undefined ? cnic : (existing?.cnic ?? null);
    const identityKey = normId(effectivePassport) || normId(effectiveCnic) || null;
    if (identityKey) {
      const clash = await store.findProfileByIdentityKey(identityKey, student.id);
      if (clash) {
        const reason = normId(effectivePassport) ? "duplicate_passport" : "duplicate_cnic";
        await blockForDuplicate(student, reason, clash.studentId, identityKey);
        res.status(403).json({
          ok: false,
          blocked: true,
          message: "This identity is already registered on another account. Your account has been blocked and flagged for Super Admin review.",
        });
        return;
      }
      patch.identityKey = identityKey;
    }
    await store.upsertProfile(student.id, patch as never);
    res.json({ ok: true, blocked: false, message: "Profile saved" });
  }),
);

vaultRouter.post(
  "/documents/upload",
  asyncHandler(async (req: Request, res: Response) => {
    const body = parseBody(uploadDocumentSchema, req.body);
    const store = getStore();
    const student = await requireActiveStudent(req);
    let bytes: Buffer;
    try {
      bytes = Buffer.from(body.dataBase64, "base64");
    } catch {
      throw new ApiError(400, "invalid_file", "dataBase64 is not valid base64");
    }
    if (bytes.length === 0) throw new ApiError(400, "invalid_file", "Uploaded file is empty");
    if (bytes.length > MAX_DOCUMENT_BYTES) {
      throw new ApiError(400, "file_too_large", `File exceeds the ${MAX_DOCUMENT_BYTES}-byte limit`);
    }
    const fingerprint = sha256Hex(bytes);
    if (!SHARED_DOC_TYPES.has(body.docType.trim().toLowerCase())) {
      const clash = await store.findDocumentBySha256(fingerprint, student.id);
      if (clash) {
        await blockForDuplicate(student, "duplicate_document", clash.studentId, fingerprint);
        res.status(403).json({
          ok: false,
          blocked: true,
          message: "An identical document already exists on another account. Your account has been blocked and flagged for Super Admin review.",
        });
        return;
      }
    }
    const documentId = randomUUID();
    const storagePath = `${student.id}/${documentId}/${body.fileName}`;
    await store.uploadObject(storagePath, bytes, body.mimeType);
    const doc = await store.createDocument({
      studentId: student.id,
      category: body.category,
      docType: body.docType,
      fileName: body.fileName,
      mimeType: body.mimeType,
      sizeBytes: bytes.length,
      storagePath,
      sha256: fingerprint,
      status: "Verified",
    });
    res.status(201).json({ ok: true, blocked: false, message: "Document uploaded", documentId: doc.id });
  }),
);

vaultRouter.get(
  "/documents",
  asyncHandler(async (req: Request, res: Response) => {
    const student = await authenticate(req);
    const store = getStore();
    const docs = await store.listDocuments(student.id);
    res.json({
      documents: docs.map((d) => ({
        id: d.id,
        category: d.category,
        docType: d.docType,
        fileName: d.fileName,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        status: d.status,
        sha256: d.sha256,
        createdAt: d.createdAt,
      })),
    });
  }),
);

vaultRouter.delete(
  "/documents/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const student = await requireActiveStudent(req);
    const store = getStore();
    const doc = await store.getDocument(String(req.params.id));
    if (!doc || doc.studentId !== student.id) {
      throw new ApiError(404, "not_found", "Document not found");
    }
    await store.deleteObject(doc.storagePath);
    await store.deleteDocument(doc.id);
    res.json({ ok: true });
  }),
);

/**
 * NEW in the rebuild (no download existed in applyra-2): signed-URL
 * download, own-only, short expiry (5 minutes).
 */
vaultRouter.get(
  "/documents/:id/download",
  asyncHandler(async (req: Request, res: Response) => {
    const student = await authenticate(req);
    const store = getStore();
    const doc = await store.getDocument(String(req.params.id));
    if (!doc || doc.studentId !== student.id) {
      throw new ApiError(404, "not_found", "Document not found");
    }
    const url = await store.createSignedUrl(doc.storagePath, 300);
    res.json({ url, expiresInSeconds: 300, fileName: doc.fileName });
  }),
);

/**
 * Serves bytes for signed URLs minted by the in-memory store (used by
 * tests and by any deployment without Supabase Storage). Supabase
 * signed URLs point at Supabase directly and never hit this route.
 */
vaultRouter.get(
  "/documents/content",
  asyncHandler(async (req: Request, res: Response) => {
    const sig = String(req.query.sig ?? "");
    const store = getStore();
    if (!(store instanceof MemoryStore) || !sig) {
      throw new ApiError(404, "not_found", "Not found");
    }
    const resolved = store.resolveSig(sig);
    if (!resolved) throw new ApiError(401, "unauthorized", "Signed URL expired or invalid");
    res.setHeader("Content-Type", "application/octet-stream");
    res.send(resolved.bytes);
  }),
);
