/** Zod schemas for every action's inputs. */
import { z } from "zod";
import { ApiError } from "./errors";
import { PROFILE_FIELDS } from "./store/types";

export const emailSchema = z.string().email().max(254);
export const tokenSchema = z.string().min(1).max(256);

const profileFieldSchema = z.string().max(500).nullable().optional();

export const registerSchema = z.object({
  fullName: z.string().min(2).max(80),
  email: emailSchema,
  password: z.string().min(6).max(100),
});

export const verifyEmailSchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/),
});

export const emailOnlySchema = z.object({ email: emailSchema });

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(100),
});

export const tokenOnlySchema = z.object({ token: tokenSchema });

export const resetPasswordSchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/),
  newPassword: z.string().min(6).max(100),
});

export const googleLoginSchema = z.object({
  idToken: z.string().min(10).max(4096),
});

export const saveProfileSchema = z.object({
  token: tokenSchema,
  profile: z
    .object(Object.fromEntries(PROFILE_FIELDS.map((f) => [f, profileFieldSchema])) as Record<string, typeof profileFieldSchema>)
    .partial(),
});

export const uploadDocumentSchema = z.object({
  token: tokenSchema,
  category: z.string().min(1).max(100),
  docType: z.string().min(1).max(100),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(127),
  dataBase64: z.string().min(1).max(8_000_000),
});

export const checkEligibilitySchema = z.object({
  token: tokenSchema,
  opportunityName: z.string().min(1).max(200),
  minCgpa: z.number().min(0).max(4).nullable(),
  degreeLevels: z.array(z.string().min(1).max(100)).max(20),
  requiredDocTypes: z.array(z.string().min(1).max(100)).max(20),
  languageRequired: z.boolean(),
});

export const createApplicationSchema = z.object({
  token: tokenSchema,
  opportunityId: z.string().min(1).max(200),
  opportunityName: z.string().min(1).max(200),
  country: z.string().min(1).max(100),
});

export const applicationIdSchema = z.object({
  token: tokenSchema,
  applicationId: z.string().min(1).max(100),
});

export const createTicketSchema = z.object({
  token: tokenSchema,
  subject: z.string().min(3).max(120),
  message: z.string().min(5).max(2000),
});

export const startJazzCashCheckoutSchema = z.object({
  token: tokenSchema,
  paymentId: z.string().min(1).max(100),
});

export const verifyJazzCashReturnSchema = z.object({
  token: tokenSchema,
  paymentId: z.string().min(1).max(100),
  claimedStatus: z.string().min(1).max(50),
});

export const cancelJazzCashPaymentSchema = z.object({
  token: tokenSchema,
  paymentId: z.string().min(1).max(100),
});

export const adminVerifyPaymentSchema = z.object({
  token: tokenSchema,
  paymentId: z.string().min(1).max(100),
});

export const adminRecordSettlementSchema = z.object({
  token: tokenSchema,
  paymentId: z.string().min(1).max(100),
  gatewayFeePkr: z.number().nonnegative(),
  netSettlementPkr: z.number().nonnegative(),
  settlementStatus: z.string().min(1).max(100),
});

export const adminRefundPaymentSchema = z.object({
  token: tokenSchema,
  paymentId: z.string().min(1).max(100),
});

export const adminResolveCaseSchema = z.object({
  token: tokenSchema,
  caseId: z.string().min(1).max(100),
  unblock: z.boolean(),
});

/** Parse a body with a schema; throws ApiError(400) on failure. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ApiError(400, "validation_error", "Invalid input", result.error.flatten().fieldErrors);
  }
  return result.data;
}
