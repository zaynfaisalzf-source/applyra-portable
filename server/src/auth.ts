/**
 * Auth helpers: password hashing, session tokens, identity normalisation.
 *
 * DELIBERATE FIX vs applyra-2: passwords were SHA-256(salt:password).
 * New passwords use bcrypt (10 rounds). Legacy hashes still verify on
 * login and are transparently re-hashed to bcrypt on success (migration
 * path — see verifyPassword below). Never store or return a raw password.
 */
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { settings } from "./config/settings";
import type { Student } from "./store/types";

const BCRYPT_ROUNDS = 10;

/** Hash a new password with bcrypt. Returns { hash, salt: '' }. */
export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  return { hash, salt: "" };
}

/** Legacy applyra-2 hash: SHA-256 hex of `${salt}:${password}`. */
export function legacySha256Hash(salt: string, password: string): string {
  return createHash("sha256").update(`${salt}:${password}`).digest("hex");
}

/**
 * Verify a password against a stored hash. Returns:
 * - { ok: true, needsRehash: false } for a current bcrypt hash
 * - { ok: true, needsRehash: true } for a legacy SHA-256 hash (caller
 *   must re-hash to bcrypt and clear the salt)
 * - { ok: false } otherwise
 */
export async function verifyPassword(
  student: Student,
  password: string,
): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (student.passwordHash.startsWith("$2")) {
    const ok = await bcrypt.compare(password, student.passwordHash);
    return { ok, needsRehash: false };
  }
  // Legacy path: SHA-256(salt:password), hex.
  const legacy = legacySha256Hash(student.salt, password);
  return { ok: legacy === student.passwordHash, needsRehash: legacy === student.passwordHash };
}

/** New random session token (256-bit, hex). */
export function newSessionToken(): string {
  return randomBytes(32).toString("hex");
}

/** 6-digit numeric code (email verification / password reset). */
export function newSixDigitCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

/** Session expiry timestamp for a freshly issued token (fix: applyra-2
 *  sessions never expired). */
export function newSessionExpiry(): string {
  const ttlMs = settings().sessionTtlDays * 24 * 60 * 60 * 1000;
  return new Date(Date.now() + ttlMs).toISOString();
}

/** Is a stored session token still valid (present + not expired)? */
export function sessionStillValid(student: Student, token: string): boolean {
  if (!student.sessionToken || student.sessionToken !== token) return false;
  if (!student.sessionExpiresAt) return false;
  return new Date(student.sessionExpiresAt).getTime() > Date.now();
}

/** Normalise an identity number for duplicate matching: lowercase,
 *  strip every non-alphanumeric character. */
export function normId(value: string | null | undefined): string {
  if (!value) return "";
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** SHA-256 hex fingerprint of file bytes (document duplicate detection). */
export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
