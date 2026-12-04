/**
 * Applyra REST client — typed fetch wrapper for the portable Express API.
 *
 * Replaces applyra-2's `api.ts` (typed RPC proxy that POSTed
 * `{action, args}` to `./actions` via @hatch/space-sdk). Every call here is
 * a plain REST request against the Express server under `/api`.
 *
 * Base URL — ONE documented env name:
 *   VITE_API_URL — e.g. `http://localhost:3000` in local dev.
 *   Leave it UNSET (default "") and the client calls same-origin `/api`
 *   paths: in dev the Vite proxy forwards those to the Express server on
 *   :3000; in production Express serves the built client itself, so
 *   same-origin is correct there too.
 *
 * Auth — the session token returned by register/login/google is stored in
 * localStorage under `applyra_token` (same key as applyra-2) and sent as
 * `Authorization: Bearer <token>` on every authenticated call. No other
 * credential ever leaves the browser: no service-role key, no payment
 * secrets, no Google client secret in this bundle.
 *
 * Errors — the server answers failures as JSON `{ "error": "<message>" }`
 * (or `{ "message": ... }`); this client surfaces that message as an Error.
 * A 401 means the session expired: callers clear the token and send the
 * user back to the sign-in screen.
 */

export const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export const TOKEN_KEY = "applyra_token";

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? "";
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

/* ---------------------------------- types --------------------------------- */
/* Shapes mirror applyra-2's server/src/actions.ts zod outputs exactly, so
   the UI code ports 1:1. IDs are numbers (the portable server's Postgres
   serial ids), same as applyra-2's SQLite ids. */

export type Student = {
  id: number;
  email: string;
  fullName: string;
  role: string;
  status: string;
  freeCreditAvailable: boolean;
  emailVerified: boolean;
};

export type Profile = {
  dob: string;
  nationality: string;
  countryResidence: string;
  phone: string;
  cnic: string;
  passport: string;
  address: string;
  currentUniversity: string;
  degree: string;
  major: string;
  semester: string;
  cgpa: string;
  graduationYear: string;
  achievements: string;
  languageTest: string;
  languageScore: string;
  incomeRange: string;
  sponsor: string;
};

export const EMPTY_PROFILE: Profile = {
  dob: "",
  nationality: "",
  countryResidence: "",
  phone: "",
  cnic: "",
  passport: "",
  address: "",
  currentUniversity: "",
  degree: "",
  major: "",
  semester: "",
  cgpa: "",
  graduationYear: "",
  achievements: "",
  languageTest: "",
  languageScore: "",
  incomeRange: "",
  sponsor: "",
};

export type Session = {
  student: Student;
  profile: Profile;
  counts: {
    documents: number;
    verifiedDocuments: number;
    applications: number;
    submitted: number;
    inProgress: number;
    pendingPayments: number;
    notifications: number;
  };
};

export type VaultDocument = {
  id: number;
  category: string;
  docType: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: string;
  createdAt: string;
};

export type EligibilityCheck = { label: string; ok: boolean; detail: string };
export type EligibilityResult = { verdict: string; checks: EligibilityCheck[] };

export type ApplicationRow = {
  id: number;
  opportunityId: string;
  opportunityName: string;
  country: string;
  status: string;
  stage: number;
  usesFreeCredit: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Payment = {
  id: number;
  applicationId: number;
  amount: string;
  currency: string;
  status: string;
  provider: string;
  txnRef: string;
  amountPkr: string;
  gatewayStatus: string;
  gatewayFeePkr: string;
  netSettlementPkr: string;
  settlementStatus: string;
  createdAt: string;
};

export type PaymentConfig = {
  mode: string;
  configured: boolean;
  liveEnabled: boolean;
  feePkr: string;
  feeUsd: string;
};

export type CheckoutResult = {
  ok: true;
  checkoutReady: boolean;
  txnRef: string;
  amountPkr: string;
  message: string;
  redirectUrl: string;
};

export type VerifyPaymentResult = {
  ok: true;
  verified: boolean;
  status: string;
  message: string;
};

export type AppNotification = {
  id: number;
  title: string;
  body: string;
  createdAt: string;
};

export type SupportTicket = {
  id: number;
  subject: string;
  message: string;
  status: string;
  createdAt: string;
};

export type GoogleConfig = { configured: boolean; clientId: string };

export type GoogleReportTest = {
  id: number;
  name: string;
  status: string;
  detail: string;
};
export type GoogleAuthReport = {
  status: string;
  configured: boolean;
  checkedAt: string;
  tests: GoogleReportTest[];
  activationSteps: string[];
};

export type SupabaseReport = {
  connected: boolean;
  status: string;
  detail: string;
  urlConfigured: boolean;
  anonKeyConfigured: boolean;
  serviceKeyConfigured: boolean;
  migrationFiles: string[];
  remainingSteps: string[];
};

export type AdminOverview = {
  students: {
    id: number;
    email: string;
    fullName: string;
    status: string;
    role: string;
    freeCreditUsed: boolean;
    createdAt: string;
  }[];
  cases: {
    id: number;
    blockedStudentId: number;
    existingStudentId: number;
    matchType: string;
    reason: string;
    status: string;
    createdAt: string;
  }[];
  payments: (Payment & { studentId: number })[];
  tickets: { id: number; studentId: number; subject: string; status: string }[];
};

/* ------------------------------- transport -------------------------------- */

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    formData?: FormData;
    auth?: boolean;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (opts.formData) {
    body = opts.formData; // browser sets the multipart boundary
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  if (opts.auth !== false) {
    const token = getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}/api${path}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const msg =
      (data as { error?: string; message?: string } | null)?.error ??
      (data as { message?: string } | null)?.message ??
      `Request failed (${res.status})`;
    throw new ApiError(res.status, typeof msg === "string" ? msg : `Request failed (${res.status})`);
  }
  return data as T;
}

/* --------------------------------- client --------------------------------- */
/* Method names keep the applyra-2 action names so the UI port is a direct
   translation; only the transport changed (RPC -> REST). See
   PORTING-NOTES.md for the full endpoint map. */

export const api = {
  /* Auth — POST /api/auth/* (no token needed, except logout). */
  register: (body: { fullName: string; email: string; password: string }) =>
    request<{ token: string; student: Student }>("/auth/register", {
      method: "POST",
      body,
      auth: false,
    }),
  verifyEmail: (body: { email: string; code: string }) =>
    request<{ token: string; student: Student }>("/auth/verify-email", {
      method: "POST",
      body,
      auth: false,
    }),
  resendVerification: (body: { email: string }) =>
    request<{ ok: true }>("/auth/resend-verification", {
      method: "POST",
      body,
      auth: false,
    }),
  login: (body: { email: string; password: string }) =>
    request<{ token: string; student: Student }>("/auth/login", {
      method: "POST",
      body,
      auth: false,
    }),
  getGoogleConfig: () =>
    request<GoogleConfig>("/auth/google-config", { auth: false }),
  googleLogin: (body: { idToken: string }) =>
    request<{ token: string; student: Student; created: boolean }>(
      "/auth/google",
      { method: "POST", body, auth: false },
    ),
  requestPasswordReset: (body: { email: string }) =>
    request<{ ok: true }>("/auth/request-password-reset", {
      method: "POST",
      body,
      auth: false,
    }),
  resetPassword: (body: { email: string; code: string; newPassword: string }) =>
    request<{ ok: true }>("/auth/reset-password", {
      method: "POST",
      body,
      auth: false,
    }),
  logout: () => request<{ ok: true }>("/auth/logout", { method: "POST" }),

  /* Session & profile */
  getSession: () => request<Session>("/session"),
  saveProfile: (profile: Profile) =>
    request<{ ok: true; blocked: boolean; message: string }>("/profile", {
      method: "PUT",
      body: { profile },
    }),

  /* Document vault — uploads are multipart FormData (file, category,
     docType). The server stores the bytes in Supabase Storage
     (student-documents bucket) and fingerprints them server-side. */
  uploadDocument: (file: File, category: string, docType: string) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("category", category);
    fd.append("docType", docType);
    return request<{
      ok: true;
      blocked: boolean;
      message: string;
      documentId: number;
    }>("/documents", { method: "POST", formData: fd });
  },
  listDocuments: () => request<{ documents: VaultDocument[] }>("/documents"),
  deleteDocument: (id: number) =>
    request<{ ok: true }>(`/documents/${id}`, { method: "DELETE" }),
  /**
   * GET /api/documents/:id/download returns JSON `{ "url": "<signed url>" }`.
   * The signed URL is short-lived and scoped to the student's own file.
   */
  downloadDocument: async (id: number): Promise<string> => {
    const data = await request<{ url?: string; downloadUrl?: string }>(
      `/documents/${id}/download`,
    );
    const url = data.url ?? data.downloadUrl;
    if (!url) throw new Error("The server did not return a download link.");
    return url;
  },

  /* Eligibility & applications */
  checkEligibility: (body: {
    opportunityName: string;
    minCgpa: number | null;
    degreeLevels: string[];
    requiredDocTypes: string[];
    languageRequired: boolean;
  }) =>
    request<EligibilityResult>("/eligibility", { method: "POST", body }),
  createApplication: (body: {
    opportunityId: string;
    opportunityName: string;
    country: string;
  }) =>
    request<{ applicationId: number; usesFreeCredit: boolean; status: string }>(
      "/applications",
      { method: "POST", body },
    ),
  listApplications: () =>
    request<{ applications: ApplicationRow[] }>("/applications"),
  authorizeApplication: (applicationId: number) =>
    request<{ ok: true }>(`/applications/${applicationId}/authorize`, {
      method: "POST",
    }),
  advanceWorkspace: (applicationId: number) =>
    request<{ stage: number; status: string }>(
      `/applications/${applicationId}/advance`,
      { method: "POST" },
    ),
  stopAi: (applicationId: number) =>
    request<{ ok: true }>(`/applications/${applicationId}/stop-ai`, {
      method: "POST",
    }),

  /* Payments (JazzCash) */
  listPayments: () =>
    request<{ freeCreditAvailable: boolean; payments: Payment[] }>("/payments"),
  getPaymentConfig: () => request<PaymentConfig>("/payments/config"),
  startJazzCashCheckout: (paymentId: number) =>
    request<CheckoutResult>(`/payments/${paymentId}/checkout`, {
      method: "POST",
    }),
  verifyJazzCashReturn: (paymentId: number, claimedStatus: string) =>
    request<VerifyPaymentResult>(`/payments/${paymentId}/verify`, {
      method: "POST",
      body: { claimedStatus },
    }),
  cancelJazzCashPayment: (paymentId: number) =>
    request<{ ok: true }>(`/payments/${paymentId}/cancel`, { method: "POST" }),

  /* Notifications, support, export */
  listNotifications: () =>
    request<{ notifications: AppNotification[] }>("/notifications"),
  createTicket: (body: { subject: string; message: string }) =>
    request<{ ok: true }>("/support/tickets", { method: "POST", body }),
  listTickets: () => request<{ tickets: SupportTicket[] }>("/support/tickets"),
  exportData: () => request<{ json: string }>("/me/export"),

  /* Super Admin (server enforces role === admin on every call) */
  adminOverview: () => request<AdminOverview>("/admin/overview"),
  googleAuthReport: () => request<GoogleAuthReport>("/admin/reports/google"),
  supabaseReport: () => request<SupabaseReport>("/admin/reports/supabase"),
  adminVerifyPayment: (paymentId: number) =>
    request<{ ok: true }>(`/admin/payments/${paymentId}/verify`, {
      method: "POST",
    }),
  adminRecordSettlement: (body: {
    paymentId: number;
    gatewayFeePkr: string;
    netSettlementPkr: string;
    settlementStatus: string;
  }) =>
    request<{ ok: true }>(`/admin/payments/${body.paymentId}/settle`, {
      method: "POST",
      body: {
        gatewayFeePkr: body.gatewayFeePkr,
        netSettlementPkr: body.netSettlementPkr,
        settlementStatus: body.settlementStatus,
      },
    }),
  adminRefundPayment: (paymentId: number) =>
    request<{ ok: true }>(`/admin/payments/${paymentId}/refund`, {
      method: "POST",
    }),
  adminResolveCase: (body: { caseId: number; unblock: boolean }) =>
    request<{ ok: true }>(`/admin/cases/${body.caseId}/resolve`, {
      method: "POST",
      body: { unblock: body.unblock },
    }),
};

export { ApiError };
