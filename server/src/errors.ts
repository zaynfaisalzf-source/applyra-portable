/**
 * Shared route helpers: errors, token auth, admin guard, duplicate-block.
 */
import type { NextFunction, Request, Response } from "express";
import { sessionStillValid } from "./auth";
import { getStore } from "./store";
import type { Student } from "./store/types";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) });
    return;
  }
  // eslint-disable-next-line no-console
  console.error(err);
  res.status(500).json({ error: "internal_error", message: "Internal server error" });
}

/** Wrap an async route handler so rejections reach the error handler. */
export function asyncHandler(
  fn: (req: Request, res: Response) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    fn(req, res).catch(next);
  };
}

/** Token from `Authorization: Bearer <token>` or from the JSON body. */
export function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim() || null;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.token === "string" && body.token) return body.token;
  return null;
}

/** Resolve a session token to a student; 401 when missing/expired. */
export async function authenticate(req: Request): Promise<Student> {
  const token = extractToken(req);
  if (!token) throw new ApiError(401, "unauthorized", "Missing session token");
  const store = getStore();
  const student = await store.getStudentBySessionToken(token);
  if (!student || !sessionStillValid(student, token)) {
    throw new ApiError(401, "unauthorized", "Invalid or expired session");
  }
  return student;
}

/**
 * Same as authenticate, plus: blocked accounts may READ but may not
 * mutate (create applications, upload documents, pay). Call this for
 * every mutating student route.
 */
export async function requireActiveStudent(req: Request): Promise<Student> {
  const student = await authenticate(req);
  if (student.status === "blocked") {
    throw new ApiError(403, "account_blocked", "Account is blocked — contact support");
  }
  return student;
}

/** Admin guard: session must belong to a student with role 'admin'. */
export async function requireAdmin(req: Request): Promise<Student> {
  const student = await authenticate(req);
  if (student.role !== "admin") {
    throw new ApiError(403, "forbidden", "Admin only");
  }
  return student;
}

/**
 * The duplicate-identity block, applied identically for a duplicate
 * passport/CNIC (saveProfile) and a byte-identical document
 * (uploadDocument): full account block (not a rejected verification),
 * free credit revoked, session killed, a duplicate_cases row, a
 * user_authorizations row, and a notification. Returns the case.
 */
export async function blockForDuplicate(
  student: Student,
  reason: "duplicate_passport" | "duplicate_cnic" | "duplicate_document",
  duplicateOfStudentId: string | null,
  identityKey: string | null,
): Promise<void> {
  const store = getStore();
  await store.updateStudent(student.id, {
    status: "blocked",
    freeCreditUsed: 1,
    sessionToken: null,
    sessionExpiresAt: null,
  });
  await store.addUserAuthorization({
    studentId: student.id,
    status: "blocked_duplicate",
    reason,
    duplicateOfStudentId,
    reviewedBy: null,
  });
  await store.createDuplicateCase({
    studentId: student.id,
    duplicateOfStudentId,
    identityKey,
    reason,
    status: "Open",
  });
  await store.createNotification(
    student.id,
    "Account blocked — duplicate identity",
    "Your account was blocked because the same identity was already registered on another account. It has been flagged for Super Admin review.",
  );
}
