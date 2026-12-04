/**
 * Supabase Store — live implementation backed by Postgres + Storage.
 *
 * Uses the service-role client (server-only). RLS own-rows-only policies
 * are enforced in the DB (migrations 0001-0004); the service-role client is
 * used here because duplicate checks and admin reads must see across
 * accounts — every query still scopes by student id in code.
 *
 * Table/column mapping (camelCase in code <-> snake_case in Postgres):
 * students: id, email, full_name, password_hash, salt, role, status,
 *   free_credit_used, email_verified, verify_code, reset_code,
 *   session_token, session_expires_at, created_at
 * profiles: student_id PK + 18 text fields + identity_key, updated_at
 * documents: id, student_id, category, doc_type, file_name, mime_type,
 *   size_bytes, storage_path, sha256, status, created_at
 * applications / payments / payment_events / user_authorizations /
 * duplicate_cases / notifications / support_tickets — same convention.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  Application,
  DocumentRow,
  DuplicateCase,
  NotificationRow,
  Payment,
  PaymentEvent,
  Profile,
  Store,
  Student,
  SupportTicket,
  UserAuthorization,
} from "./types";

const BUCKET = "student-documents";

function nowIso(): string {
  return new Date().toISOString();
}

function desc<T extends { createdAt: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

function studentFromRow(r: Record<string, unknown>): Student {
  return {
    id: r.id as string,
    email: r.email as string,
    fullName: r.full_name as string,
    passwordHash: r.password_hash as string,
    salt: (r.salt as string) ?? "",
    role: r.role as Student["role"],
    status: r.status as Student["status"],
    freeCreditUsed: (r.free_credit_used as number) ?? 0,
    emailVerified: (r.email_verified as number) ?? 0,
    verifyCode: (r.verify_code as string | null) ?? null,
    resetCode: (r.reset_code as string | null) ?? null,
    sessionToken: (r.session_token as string | null) ?? null,
    sessionExpiresAt: (r.session_expires_at as string | null) ?? null,
    createdAt: r.created_at as string,
  };
}

function studentToRow(s: Partial<Student>): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  if (s.email !== undefined) r.email = s.email;
  if (s.fullName !== undefined) r.full_name = s.fullName;
  if (s.passwordHash !== undefined) r.password_hash = s.passwordHash;
  if (s.salt !== undefined) r.salt = s.salt;
  if (s.role !== undefined) r.role = s.role;
  if (s.status !== undefined) r.status = s.status;
  if (s.freeCreditUsed !== undefined) r.free_credit_used = s.freeCreditUsed;
  if (s.emailVerified !== undefined) r.email_verified = s.emailVerified;
  if (s.verifyCode !== undefined) r.verify_code = s.verifyCode;
  if (s.resetCode !== undefined) r.reset_code = s.resetCode;
  if (s.sessionToken !== undefined) r.session_token = s.sessionToken;
  if (s.sessionExpiresAt !== undefined) r.session_expires_at = s.sessionExpiresAt;
  return r;
}

const PROFILE_COLS: Record<keyof Omit<Profile, "studentId" | "updatedAt">, string> = {
  dob: "dob",
  nationality: "nationality",
  countryResidence: "country_residence",
  phone: "phone",
  cnic: "cnic",
  passport: "passport",
  address: "address",
  currentUniversity: "current_university",
  degree: "degree",
  major: "major",
  semester: "semester",
  cgpa: "cgpa",
  graduationYear: "graduation_year",
  achievements: "achievements",
  languageTest: "language_test",
  languageScore: "language_score",
  incomeRange: "income_range",
  sponsor: "sponsor",
  identityKey: "identity_key",
};

function profileFromRow(r: Record<string, unknown>): Profile {
  const p: Profile = {
    studentId: r.student_id as string,
    dob: null, nationality: null, countryResidence: null, phone: null,
    cnic: null, passport: null, address: null, currentUniversity: null,
    degree: null, major: null, semester: null, cgpa: null,
    graduationYear: null, achievements: null, languageTest: null,
    languageScore: null, incomeRange: null, sponsor: null,
    identityKey: null,
    updatedAt: r.updated_at as string,
  };
  for (const [key, col] of Object.entries(PROFILE_COLS)) {
    (p as unknown as Record<string, unknown>)[key] = (r[col] as string | null) ?? null;
  }
  return p;
}

function profileToRow(p: Partial<Profile>): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  for (const [key, col] of Object.entries(PROFILE_COLS)) {
    const v = (p as unknown as Record<string, unknown>)[key];
    if (v !== undefined) r[col] = v;
  }
  return r;
}

function documentFromRow(r: Record<string, unknown>): DocumentRow {
  return {
    id: r.id as string,
    studentId: r.student_id as string,
    category: r.category as string,
    docType: r.doc_type as string,
    fileName: r.file_name as string,
    mimeType: r.mime_type as string,
    sizeBytes: r.size_bytes as number,
    storagePath: r.storage_path as string,
    sha256: r.sha256 as string,
    status: r.status as string,
    createdAt: r.created_at as string,
  };
}

function applicationFromRow(r: Record<string, unknown>): Application {
  return {
    id: r.id as string,
    studentId: r.student_id as string,
    opportunityId: r.opportunity_id as string,
    opportunityName: r.opportunity_name as string,
    country: r.country as string,
    status: r.status as Application["status"],
    stage: r.stage as number,
    usesFreeCredit: r.uses_free_credit as boolean,
    authorizedAt: (r.authorized_at as string | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function paymentFromRow(r: Record<string, unknown>): Payment {
  return {
    id: r.id as string,
    studentId: r.student_id as string,
    applicationId: r.application_id as string,
    amount: String(r.amount),
    currency: r.currency as string,
    status: r.status as Payment["status"],
    provider: r.provider as Payment["provider"],
    txnRef: (r.txn_ref as string | null) ?? null,
    amountPkr: (r.amount_pkr as number | null) ?? null,
    gatewayStatus: r.gateway_status as string,
    gatewayFeePkr: (r.gateway_fee_pkr as number | null) ?? null,
    netSettlementPkr: (r.net_settlement_pkr as number | null) ?? null,
    settlementStatus: r.settlement_status as string,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export class SupabaseStore implements Store {
  readonly kind = "supabase" as const;
  private client: SupabaseClient;

  constructor(supabaseUrl: string, serviceRoleKey: string) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  private async one<T>(q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
    const { data, error } = await q;
    if (error) throw error;
    return data;
  }

  async countStudents(): Promise<number> {
    const { count, error } = await this.client.from("students").select("id", { count: "exact", head: true });
    if (error) throw error;
    return count ?? 0;
  }

  async createStudent(s: Omit<Student, "id" | "createdAt">): Promise<Student> {
    const { data, error } = await this.client
      .from("students")
      .insert(studentToRow(s))
      .select()
      .single();
    if (error) throw error;
    return studentFromRow(data as Record<string, unknown>);
  }

  async getStudentById(id: string): Promise<Student | null> {
    const { data, error } = await this.client.from("students").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? studentFromRow(data as Record<string, unknown>) : null;
  }

  async getStudentByEmail(email: string): Promise<Student | null> {
    const { data, error } = await this.client
      .from("students")
      .select("*")
      .ilike("email", email)
      .maybeSingle();
    if (error) throw error;
    return data ? studentFromRow(data as Record<string, unknown>) : null;
  }

  async getStudentBySessionToken(token: string): Promise<Student | null> {
    const { data, error } = await this.client
      .from("students")
      .select("*")
      .eq("session_token", token)
      .maybeSingle();
    if (error) throw error;
    return data ? studentFromRow(data as Record<string, unknown>) : null;
  }

  async updateStudent(id: string, patch: Partial<Student>): Promise<Student | null> {
    const { data, error } = await this.client
      .from("students")
      .update(studentToRow(patch))
      .eq("id", id)
      .select()
      .maybeSingle();
    if (error) throw error;
    return data ? studentFromRow(data as Record<string, unknown>) : null;
  }

  async createEmptyProfile(studentId: string): Promise<Profile> {
    const { data, error } = await this.client
      .from("profiles")
      .insert({ student_id: studentId })
      .select()
      .single();
    if (error) throw error;
    return profileFromRow(data as Record<string, unknown>);
  }

  async getProfile(studentId: string): Promise<Profile | null> {
    const { data, error } = await this.client.from("profiles").select("*").eq("student_id", studentId).maybeSingle();
    if (error) throw error;
    return data ? profileFromRow(data as Record<string, unknown>) : null;
  }

  async upsertProfile(studentId: string, patch: Partial<Profile>): Promise<Profile> {
    const row = { student_id: studentId, ...profileToRow(patch), updated_at: nowIso() };
    const { data, error } = await this.client
      .from("profiles")
      .upsert(row, { onConflict: "student_id" })
      .select()
      .single();
    if (error) throw error;
    return profileFromRow(data as Record<string, unknown>);
  }

  async findProfileByIdentityKey(identityKey: string, excludeStudentId?: string): Promise<Profile | null> {
    if (!identityKey) return null;
    let q = this.client.from("profiles").select("*").eq("identity_key", identityKey);
    if (excludeStudentId) q = q.neq("student_id", excludeStudentId);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    return data ? profileFromRow(data as Record<string, unknown>) : null;
  }

  async createDocument(d: Omit<DocumentRow, "id" | "createdAt">): Promise<DocumentRow> {
    const { data, error } = await this.client
      .from("documents")
      .insert({
        student_id: d.studentId,
        category: d.category,
        doc_type: d.docType,
        file_name: d.fileName,
        mime_type: d.mimeType,
        size_bytes: d.sizeBytes,
        storage_path: d.storagePath,
        sha256: d.sha256,
        status: d.status,
      })
      .select()
      .single();
    if (error) throw error;
    return documentFromRow(data as Record<string, unknown>);
  }

  async getDocument(id: string): Promise<DocumentRow | null> {
    const { data, error } = await this.client.from("documents").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? documentFromRow(data as Record<string, unknown>) : null;
  }

  async listDocuments(studentId: string): Promise<DocumentRow[]> {
    const { data, error } = await this.client
      .from("documents")
      .select("*")
      .eq("student_id", studentId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map(documentFromRow);
  }

  async deleteDocument(id: string): Promise<void> {
    const { error } = await this.client.from("documents").delete().eq("id", id);
    if (error) throw error;
  }

  async findDocumentBySha256(sha256: string, excludeStudentId?: string): Promise<DocumentRow | null> {
    let q = this.client.from("documents").select("*").eq("sha256", sha256);
    if (excludeStudentId) q = q.neq("student_id", excludeStudentId);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    return data ? documentFromRow(data as Record<string, unknown>) : null;
  }

  async createApplication(a: Omit<Application, "id" | "createdAt" | "updatedAt">): Promise<Application> {
    const { data, error } = await this.client
      .from("applications")
      .insert({
        student_id: a.studentId,
        opportunity_id: a.opportunityId,
        opportunity_name: a.opportunityName,
        country: a.country,
        status: a.status,
        stage: a.stage,
        uses_free_credit: a.usesFreeCredit,
        authorized_at: a.authorizedAt,
      })
      .select()
      .single();
    if (error) throw error;
    return applicationFromRow(data as Record<string, unknown>);
  }

  async getApplication(id: string): Promise<Application | null> {
    const { data, error } = await this.client.from("applications").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? applicationFromRow(data as Record<string, unknown>) : null;
  }

  async listApplications(studentId: string): Promise<Application[]> {
    const { data, error } = await this.client
      .from("applications")
      .select("*")
      .eq("student_id", studentId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map(applicationFromRow);
  }

  async updateApplication(id: string, patch: Partial<Application>): Promise<Application | null> {
    const row: Record<string, unknown> = { updated_at: nowIso() };
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.stage !== undefined) row.stage = patch.stage;
    if (patch.authorizedAt !== undefined) row.authorized_at = patch.authorizedAt;
    if (patch.usesFreeCredit !== undefined) row.uses_free_credit = patch.usesFreeCredit;
    const { data, error } = await this.client
      .from("applications")
      .update(row)
      .eq("id", id)
      .select()
      .maybeSingle();
    if (error) throw error;
    return data ? applicationFromRow(data as Record<string, unknown>) : null;
  }

  async findActiveApplication(studentId: string, opportunityId: string): Promise<Application | null> {
    const { data, error } = await this.client
      .from("applications")
      .select("*")
      .eq("student_id", studentId)
      .eq("opportunity_id", opportunityId)
      .neq("status", "Cancelled")
      .maybeSingle();
    if (error) throw error;
    return data ? applicationFromRow(data as Record<string, unknown>) : null;
  }

  async createPayment(p: Omit<Payment, "id" | "createdAt" | "updatedAt">): Promise<Payment> {
    const { data, error } = await this.client
      .from("payments")
      .insert({
        student_id: p.studentId,
        application_id: p.applicationId,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        provider: p.provider,
        txn_ref: p.txnRef,
        amount_pkr: p.amountPkr,
        gateway_status: p.gatewayStatus,
        gateway_fee_pkr: p.gatewayFeePkr,
        net_settlement_pkr: p.netSettlementPkr,
        settlement_status: p.settlementStatus,
      })
      .select()
      .single();
    if (error) throw error;
    return paymentFromRow(data as Record<string, unknown>);
  }

  async getPayment(id: string): Promise<Payment | null> {
    const { data, error } = await this.client.from("payments").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? paymentFromRow(data as Record<string, unknown>) : null;
  }

  async listPayments(studentId: string): Promise<Payment[]> {
    const { data, error } = await this.client
      .from("payments")
      .select("*")
      .eq("student_id", studentId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map(paymentFromRow);
  }

  async listAllPayments(): Promise<Payment[]> {
    const { data, error } = await this.client.from("payments").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map(paymentFromRow);
  }

  async updatePayment(id: string, patch: Partial<Payment>): Promise<Payment | null> {
    const row: Record<string, unknown> = { updated_at: nowIso() };
    const map: Record<string, string> = {
      status: "status", provider: "provider", txnRef: "txn_ref", amountPkr: "amount_pkr",
      gatewayStatus: "gateway_status", gatewayFeePkr: "gateway_fee_pkr",
      netSettlementPkr: "net_settlement_pkr", settlementStatus: "settlement_status",
    };
    for (const [key, col] of Object.entries(map)) {
      const v = (patch as unknown as Record<string, unknown>)[key];
      if (v !== undefined) row[col] = v;
    }
    const { data, error } = await this.client.from("payments").update(row).eq("id", id).select().maybeSingle();
    if (error) throw error;
    return data ? paymentFromRow(data as Record<string, unknown>) : null;
  }

  async addPaymentEvent(paymentId: string, eventType: string, payload: Record<string, unknown>): Promise<PaymentEvent> {
    const { data, error } = await this.client
      .from("payment_events")
      .insert({ payment_id: paymentId, event_type: eventType, payload })
      .select()
      .single();
    if (error) throw error;
    const r = data as Record<string, unknown>;
    return {
      id: r.id as string,
      paymentId: r.payment_id as string,
      eventType: r.event_type as string,
      payload: (r.payload as Record<string, unknown>) ?? {},
      createdAt: r.created_at as string,
    };
  }

  async addUserAuthorization(a: Omit<UserAuthorization, "id" | "createdAt" | "updatedAt">): Promise<UserAuthorization> {
    const { data, error } = await this.client
      .from("user_authorizations")
      .insert({
        student_id: a.studentId,
        status: a.status,
        reason: a.reason,
        duplicate_of_student_id: a.duplicateOfStudentId,
        reviewed_by: a.reviewedBy,
      })
      .select()
      .single();
    if (error) throw error;
    const r = data as Record<string, unknown>;
    return {
      id: r.id as string, studentId: r.student_id as string, status: r.status as string,
      reason: r.reason as string, duplicateOfStudentId: (r.duplicate_of_student_id as string | null) ?? null,
      reviewedBy: (r.reviewed_by as string | null) ?? null,
      createdAt: r.created_at as string, updatedAt: r.updated_at as string,
    };
  }

  async createDuplicateCase(c: Omit<DuplicateCase, "id" | "createdAt">): Promise<DuplicateCase> {
    const { data, error } = await this.client
      .from("duplicate_cases")
      .insert({
        student_id: c.studentId,
        duplicate_of_student_id: c.duplicateOfStudentId,
        identity_key: c.identityKey,
        reason: c.reason,
        status: c.status,
      })
      .select()
      .single();
    if (error) throw error;
    const r = data as Record<string, unknown>;
    return {
      id: r.id as string, studentId: r.student_id as string,
      duplicateOfStudentId: (r.duplicate_of_student_id as string | null) ?? null,
      identityKey: (r.identity_key as string | null) ?? null,
      reason: r.reason as string, status: r.status as string, createdAt: r.created_at as string,
    };
  }

  async getDuplicateCase(id: string): Promise<DuplicateCase | null> {
    const { data, error } = await this.client.from("duplicate_cases").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const r = data as Record<string, unknown>;
    return {
      id: r.id as string, studentId: r.student_id as string,
      duplicateOfStudentId: (r.duplicate_of_student_id as string | null) ?? null,
      identityKey: (r.identity_key as string | null) ?? null,
      reason: r.reason as string, status: r.status as string, createdAt: r.created_at as string,
    };
  }

  async listDuplicateCases(): Promise<DuplicateCase[]> {
    const { data, error } = await this.client.from("duplicate_cases").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map((r) => ({
      id: r.id as string, studentId: r.student_id as string,
      duplicateOfStudentId: (r.duplicate_of_student_id as string | null) ?? null,
      identityKey: (r.identity_key as string | null) ?? null,
      reason: r.reason as string, status: r.status as string, createdAt: r.created_at as string,
    }));
  }

  async updateDuplicateCase(id: string, patch: Partial<DuplicateCase>): Promise<DuplicateCase | null> {
    const row: Record<string, unknown> = {};
    if (patch.status !== undefined) row.status = patch.status;
    const { data, error } = await this.client.from("duplicate_cases").update(row).eq("id", id).select().maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const r = data as Record<string, unknown>;
    return {
      id: r.id as string, studentId: r.student_id as string,
      duplicateOfStudentId: (r.duplicate_of_student_id as string | null) ?? null,
      identityKey: (r.identity_key as string | null) ?? null,
      reason: r.reason as string, status: r.status as string, createdAt: r.created_at as string,
    };
  }

  async createNotification(studentId: string, title: string, body: string): Promise<NotificationRow> {
    const { data, error } = await this.client
      .from("notifications")
      .insert({ student_id: studentId, title, body })
      .select()
      .single();
    if (error) throw error;
    const r = data as Record<string, unknown>;
    return { id: r.id as string, studentId: r.student_id as string, title: r.title as string, body: r.body as string, createdAt: r.created_at as string };
  }

  async listNotifications(studentId: string, limit = 50): Promise<NotificationRow[]> {
    const { data, error } = await this.client
      .from("notifications")
      .select("*")
      .eq("student_id", studentId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data as Record<string, unknown>[]).map((r) => ({
      id: r.id as string, studentId: r.student_id as string, title: r.title as string,
      body: r.body as string, createdAt: r.created_at as string,
    }));
  }

  async createTicket(t: Omit<SupportTicket, "id" | "createdAt">): Promise<SupportTicket> {
    const { data, error } = await this.client
      .from("support_tickets")
      .insert({ student_id: t.studentId, subject: t.subject, message: t.message, status: t.status })
      .select()
      .single();
    if (error) throw error;
    const r = data as Record<string, unknown>;
    return {
      id: r.id as string, studentId: r.student_id as string, subject: r.subject as string,
      message: r.message as string, status: r.status as string, createdAt: r.created_at as string,
    };
  }

  async listTickets(studentId: string): Promise<SupportTicket[]> {
    const { data, error } = await this.client
      .from("support_tickets")
      .select("*")
      .eq("student_id", studentId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map((r) => ({
      id: r.id as string, studentId: r.student_id as string, subject: r.subject as string,
      message: r.message as string, status: r.status as string, createdAt: r.created_at as string,
    }));
  }

  async listAllTickets(): Promise<SupportTicket[]> {
    const { data, error } = await this.client.from("support_tickets").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map((r) => ({
      id: r.id as string, studentId: r.student_id as string, subject: r.subject as string,
      message: r.message as string, status: r.status as string, createdAt: r.created_at as string,
    }));
  }

  async listAllStudents(): Promise<Student[]> {
    const { data, error } = await this.client.from("students").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return (data as Record<string, unknown>[]).map(studentFromRow);
  }

  // storage
  async uploadObject(storagePath: string, bytes: Buffer, mimeType: string): Promise<void> {
    const { error } = await this.client.storage.from(BUCKET).upload(storagePath, bytes, {
      contentType: mimeType,
      upsert: false,
    });
    if (error) throw error;
  }

  async deleteObject(storagePath: string): Promise<void> {
    const { error } = await this.client.storage.from(BUCKET).remove([storagePath]);
    if (error) throw error;
  }

  async createSignedUrl(storagePath: string, expiresInSeconds: number): Promise<string> {
    const { data, error } = await this.client.storage.from(BUCKET).createSignedUrl(storagePath, expiresInSeconds);
    if (error) throw error;
    return data.signedUrl;
  }
}

// Keep `desc` referenced (used by list helpers if ordering is ever done client-side).
void desc;
