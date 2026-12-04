/**
 * Runtime settings — lazy env reads with safe defaults.
 *
 * Unlike src/config/env.ts (which throws at boot when Supabase vars are
 * missing), this module never throws: the API must stay importable in
 * tests and in environments where Supabase is not yet wired up. Secrets
 * are never logged or returned by any endpoint.
 *
 * Public Google Client ID below is the value supplied in the rebuild
 * brief (a public identifier, not a secret). The Client Secret lives in
 * Supabase only and is never referenced here.
 */
export const GOOGLE_CLIENT_ID_DEFAULT =
  "374592122672-l62oaaugsk5153fbe7ltpvqgsahdjf87.apps.googleusercontent.com";

export const SUPER_ADMIN_EMAIL_DEFAULT = "zaynfaisalzf@gmail.com";

/** Default sender identity for verification/reset emails.
 *  Resend only delivers from domains verified in the Resend dashboard
 *  (or its test sender onboarding@resend.dev); see .env.example. */
export const EMAIL_FROM_DEFAULT = "Applyra <noreply@applyra.app>";

/** Session lifetime for Applyra-issued tokens. The original applyra-2
 *  sessions never expired; this is a deliberate fix (see ENDPOINTS.md). */
export const SESSION_TTL_DAYS_DEFAULT = 30;

export interface Settings {
  nodeEnv: string;
  supabaseUrl: string | undefined;
  supabaseAnonKey: string | undefined;
  supabaseServiceRoleKey: string | undefined;
  siteUrl: string;
  googleClientId: string;
  jazzcashMode: "sandbox" | "live";
  jazzcashMerchantId: string | undefined;
  jazzcashPassword: string | undefined;
  jazzcashIntegritySalt: string | undefined;
  jazzcashCheckoutUrl: string | undefined;
  jazzcashInquiryUrl: string | undefined;
  jazzcashReturnUrl: string | undefined;
  jazzcashFeePkr: number;
  superAdminEmail: string;
  sessionTtlDays: number;
  /** Resend API key for verification/reset emails. Undefined = mail
   *  is not configured; the server still starts and auth still works,
   *  but no email is sent (see src/mail.ts). Never logged. */
  resendApiKey: string | undefined;
  /** Sender identity for verification/reset emails. */
  emailFrom: string;
  /** Test-only overrides (set via setTestSettings). Never used in prod. */
  testOverrides?: Partial<Settings>;
}

let testOverrides: Partial<Settings> = {};

export function setTestSettings(overrides: Partial<Settings>): void {
  testOverrides = { ...testOverrides, ...overrides };
}

export function clearTestSettings(): void {
  testOverrides = {};
}

function readSettings(): Settings {
  const env = process.env;
  const base: Settings = {
    nodeEnv: env.NODE_ENV ?? "development",
    supabaseUrl: env.SUPABASE_URL || undefined,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || undefined,
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || undefined,
    siteUrl: env.SITE_URL ?? "http://localhost:3000",
    googleClientId: env.GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID_DEFAULT,
    jazzcashMode: env.JAZZCASH_MODE === "live" ? "live" : "sandbox",
    jazzcashMerchantId: env.JAZZCASH_MERCHANT_ID || undefined,
    jazzcashPassword: env.JAZZCASH_PASSWORD || undefined,
    jazzcashIntegritySalt: env.JAZZCASH_INTEGRITY_SALT || undefined,
    jazzcashCheckoutUrl: env.JAZZCASH_CHECKOUT_URL || undefined,
    jazzcashInquiryUrl: env.JAZZCASH_INQUIRY_URL || undefined,
    jazzcashReturnUrl: env.JAZZCASH_RETURN_URL || undefined,
    jazzcashFeePkr: Number(env.JAZZCASH_FEE_PKR ?? 2800) || 2800,
    superAdminEmail: env.SUPER_ADMIN_EMAIL || SUPER_ADMIN_EMAIL_DEFAULT,
    sessionTtlDays:
      Number(env.SESSION_TTL_DAYS ?? SESSION_TTL_DAYS_DEFAULT) ||
      SESSION_TTL_DAYS_DEFAULT,
    resendApiKey: env.RESEND_API_KEY || undefined,
    emailFrom: env.EMAIL_FROM || EMAIL_FROM_DEFAULT,
  };
  return { ...base, ...testOverrides };
}

/** Read current settings (env + any test overrides). */
export function settings(): Settings {
  return readSettings();
}

/** True when the server has enough Supabase config to use the live store. */
export function supabaseConfigured(s: Settings = readSettings()): boolean {
  return Boolean(s.supabaseUrl && s.supabaseAnonKey && s.supabaseServiceRoleKey);
}

/** True when a Resend API key is configured, i.e. verification/reset
 *  emails can actually be sent. False is not an error — auth still
 *  works and codes are still generated; only delivery is skipped. */
export function mailConfigured(s: Settings = readSettings()): boolean {
  return Boolean(s.resendApiKey);
}
