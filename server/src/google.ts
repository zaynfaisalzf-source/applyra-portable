/**
 * Google ID-token verification via Google's tokeninfo endpoint.
 *
 * Checks: audience == our Client ID, issuer accounts.google.com (or
 * https://accounts.google.com), not expired, email present and verified.
 * A tampered/expired token is rejected and no session is created.
 *
 * The verifier is injectable (setGoogleVerifier) so tests can simulate
 * valid/invalid tokens without network access. Production always uses
 * the live tokeninfo call.
 */
import { settings } from "./config/settings";

export interface VerifiedGoogleIdentity {
  email: string;
  fullName: string;
  emailVerified: boolean;
}

export type GoogleVerifier = (idToken: string) => Promise<VerifiedGoogleIdentity | null>;

async function liveVerify(idToken: string): Promise<VerifiedGoogleIdentity | null> {
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const data = (await res.json()) as Record<string, unknown>;
  const clientId = settings().googleClientId;
  if (data.aud !== clientId) return null;
  if (data.iss !== "accounts.google.com" && data.iss !== "https://accounts.google.com") return null;
  const exp = Number(data.exp ?? 0);
  if (!exp || exp * 1000 <= Date.now()) return null;
  const email = String(data.email ?? "");
  if (!email) return null;
  if (data.email_verified !== "true" && data.email_verified !== true) return null;
  return {
    email,
    fullName: String(data.name ?? email.split("@")[0]),
    emailVerified: true,
  };
}

let verifier: GoogleVerifier = liveVerify;

export function setGoogleVerifier(v: GoogleVerifier): void {
  verifier = v;
}

export function resetGoogleVerifier(): void {
  verifier = liveVerify;
}

export async function verifyGoogleIdToken(idToken: string): Promise<VerifiedGoogleIdentity | null> {
  return verifier(idToken);
}
