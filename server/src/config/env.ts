/**
 * Environment configuration — validated at boot with zod.
 *
 * No secret values live in this file or in the repo. Values come from
 * process.env (locally: .env — never committed; on Railway: dashboard vars).
 * The service-role key is server-only and must never be exposed to the client.
 */
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),

  // Supabase project "applyra" (ref yruoqrkmnibaqmpfuyiw).
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  // Canonical public URL of the deployed app (Railway public URL in prod).
  SITE_URL: z.string().url(),

  // Google OAuth — client ID only; the client secret lives in Supabase.
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),

  // JazzCash — sandbox first. Live is disabled until merchant approval.
  JAZZCASH_MODE: z.enum(["sandbox", "live"]).default("sandbox"),
  JAZZCASH_MERCHANT_ID: z.string().min(1).optional(),
  JAZZCASH_PASSWORD: z.string().min(1).optional(),
  JAZZCASH_INTEGRITY_SALT: z.string().min(1).optional(),
  JAZZCASH_CHECKOUT_URL: z.string().url().optional(),
  JAZZCASH_INQUIRY_URL: z.string().url().optional(),
  JAZZCASH_RETURN_URL: z.string().url().optional(),
  JAZZCASH_FEE_PKR: z.coerce.number().int().positive().default(2800),

  // Super Admin — Bilal Faisal only.
  SUPER_ADMIN_EMAIL: z.string().email().default("zaynfaisalzf@gmail.com"),

  // Resend — email delivery for verification/reset codes. OPTIONAL:
  // without RESEND_API_KEY the server still starts and auth still works,
  // but no email is sent (see src/mail.ts). Never commit a real key.
  RESEND_API_KEY: z.string().min(1).optional(),
  // Sender identity for verification/reset emails. Must be a domain
  // verified in the Resend dashboard (or onboarding@resend.dev for
  // initial testing); defaults to Applyra <noreply@applyra.app>.
  EMAIL_FROM: z.string().min(1).optional(),

  // Postgres connection string (only if a direct DB connection is needed
  // in addition to the Supabase client; not required for normal operation).
  DATABASE_URL: z.string().url().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    throw new Error("Invalid environment configuration — see .env.example for required names.");
  }
  return parsed.data;
}
