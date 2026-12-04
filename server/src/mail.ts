/**
 * Mail transport — Resend HTTP API for verification/reset code emails.
 *
 * Uses the global fetch (Node 20+) against https://api.resend.com/emails,
 * so no extra dependency is needed. The API key comes from RESEND_API_KEY
 * (server-only env var; never committed, never logged, never returned).
 *
 * Graceful degradation (required behaviour):
 * - No RESEND_API_KEY configured -> the send is skipped with a clear
 *   server log line. The server still starts and the auth endpoints
 *   still work exactly as before (codes are generated and stored);
 *   only delivery is skipped.
 * - Resend unreachable / non-2xx -> the failure is logged (status only)
 *   and the send reports false. The caller must NOT fail the request
 *   because an email could not be sent.
 *
 * Security: the 6-digit code and the API key are NEVER logged and NEVER
 * included in any API response. Only the send outcome is logged.
 *
 * The fetch implementation is injectable (setMailFetch) so tests can
 * capture the outgoing Resend request without network access — the
 * same pattern as setGoogleVerifier in ./google.ts. Production always
 * uses the live Resend call.
 */
import { settings } from "./config/settings";

const RESEND_API_URL = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;

let fetchImpl: typeof fetch = globalThis.fetch;

export function setMailFetch(f: typeof fetch): void {
  fetchImpl = f;
}

export function resetMailFetch(): void {
  fetchImpl = globalThis.fetch;
}

interface MailPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Send one email via Resend. Returns true when Resend accepted it
 * (HTTP 2xx), false otherwise. Never throws.
 */
async function sendMail({ to, subject, html, text }: MailPayload): Promise<boolean> {
  const { resendApiKey, emailFrom } = settings();
  if (!resendApiKey) {
    // eslint-disable-next-line no-console
    console.log("[mail] RESEND_API_KEY not configured — email send skipped (code still stored server-side)");
    return false;
  }
  try {
    const res = await fetchImpl(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: emailFrom, to: [to], subject, html, text }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Log the status only — never the response body, the code or the key.
      // eslint-disable-next-line no-console
      console.error(`[mail] Resend send failed: HTTP ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    // Network error / timeout / abort — delivery failed, auth must not fail.
    // eslint-disable-next-line no-console
    console.error(`[mail] Resend send error: ${err instanceof Error ? err.message : "unknown error"}`);
    return false;
  }
}

function codeEmailHtml(title: string, intro: string, code: string, outro: string): string {
  return [
    `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#17151f">`,
    `<h2 style="color:#8b5cf6;margin:0 0 8px">Applyra</h2>`,
    `<h3 style="margin:0 0 12px">${title}</h3>`,
    `<p>${intro}</p>`,
    `<p style="font-size:28px;letter-spacing:6px;font-weight:bold;background:#f3f1fb;border:1px solid #e4e0f5;border-radius:8px;padding:14px 10px;text-align:center">${code}</p>`,
    `<p>${outro}</p>`,
    `<p style="color:#6b6b7a;font-size:12px">If you did not request this code, you can safely ignore this email.</p>`,
    `</div>`,
  ].join("\n");
}

/** Email the 6-digit email-verification code. Returns true if sent. */
export async function sendVerificationEmail(to: string, code: string): Promise<boolean> {
  return sendMail({
    to,
    subject: "Your Applyra verification code",
    html: codeEmailHtml(
      "Verify your email",
      "Welcome to Applyra. Enter this code on Applyra to verify your email address and unlock your dashboard:",
      code,
      "This code was generated for your Applyra account.",
    ),
    text: [
      "Welcome to Applyra.",
      "Enter this code on Applyra to verify your email address:",
      "",
      code,
      "",
      "If you did not request this code, you can safely ignore this email.",
    ].join("\n"),
  });
}

/** Email the 6-digit password-reset code. Returns true if sent. */
export async function sendPasswordResetEmail(to: string, code: string): Promise<boolean> {
  return sendMail({
    to,
    subject: "Reset your Applyra password",
    html: codeEmailHtml(
      "Reset your password",
      "You asked to reset your Applyra password. Enter this code on Applyra to set a new password:",
      code,
      "If you did not request a password reset, you can safely ignore this email — your password will not change.",
    ),
    text: [
      "You asked to reset your Applyra password.",
      "Enter this code on Applyra to set a new password:",
      "",
      code,
      "",
      "If you did not request a password reset, you can safely ignore this email — your password will not change.",
    ].join("\n"),
  });
}
