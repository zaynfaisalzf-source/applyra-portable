/**
 * In-memory Store — used by the automated test suite and as a fallback
 * when Supabase env vars are absent. NOT for production: data lives only
 * in this process. Behaviour (duplicate blocking, free credit, isolation)
 * mirrors the Supabase store exactly.
 */
import { randomUUID } from "node:crypto";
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

function nowIso(): string {
  return new Date().toISOString();
}

function desc<T extends { createdAt: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export class MemoryStore implements Store {
  readonly kind = "memory" as const;

  private students = new Map<string, Student>();
  private profiles = new Map<string, Profile>();
  private documents = new Map<string, DocumentRow>();
  private applications = new Map<string, Application>();
  private payments = new Map<string, Payment>();
  private paymentEvents: PaymentEvent[] = [];
  private authorizations: UserAuthorization[] = [];
  private duplicateCases = new Map<string, DuplicateCase>();
  private notifications: NotificationRow[] = [];
  private tickets = new Map<string, SupportTicket>();
  /** storagePath -> bytes (private bucket simulation) */
  private objects = new Map<string, Buffer>();
  /** sig token -> { storagePath, expiresAt } for signed downloads */
  private sigTokens = new Map<string, { storagePath: string; expiresAt: number }>();

  // students
  async countStudents(): Promise<number> {
    return this.students.size;
  }

  async createStudent(s: Omit<Student, "id" | "createdAt">): Promise<Student> {
    const row: Student = { ...s, id: randomUUID(), createdAt: nowIso() };
    this.students.set(row.id, row);
    return { ...row };
  }

  async getStudentById(id: string): Promise<Student | null> {
    const s = this.students.get(id);
    return s ? { ...s } : null;
  }

  async getStudentByEmail(email: string): Promise<Student | null> {
    const needle = email.toLowerCase();
    for (const s of this.students.values()) {
      if (s.email.toLowerCase() === needle) return { ...s };
    }
    return null;
  }

  async getStudentBySessionToken(token: string): Promise<Student | null> {
    for (const s of this.students.values()) {
      if (s.sessionToken === token) return { ...s };
    }
    return null;
  }

  async updateStudent(id: string, patch: Partial<Student>): Promise<Student | null> {
    const s = this.students.get(id);
    if (!s) return null;
    const next = { ...s, ...patch };
    this.students.set(id, next);
    return { ...next };
  }

  // profiles
  async createEmptyProfile(studentId: string): Promise<Profile> {
    const p: Profile = {
      studentId,
      dob: null,
      nationality: null,
      countryResidence: null,
      phone: null,
      cnic: null,
      passport: null,
      address: null,
      currentUniversity: null,
      degree: null,
      major: null,
      semester: null,
      cgpa: null,
      graduationYear: null,
      achievements: null,
      languageTest: null,
      languageScore: null,
      incomeRange: null,
      sponsor: null,
      identityKey: null,
      updatedAt: nowIso(),
    };
    this.profiles.set(studentId, p);
    return { ...p };
  }

  async getProfile(studentId: string): Promise<Profile | null> {
    const p = this.profiles.get(studentId);
    return p ? { ...p } : null;
  }

  async upsertProfile(studentId: string, patch: Partial<Profile>): Promise<Profile> {
    const existing = this.profiles.get(studentId);
    const next: Profile = existing
      ? { ...existing, ...patch, studentId, updatedAt: nowIso() }
      : {
          ...(await this.createEmptyProfile(studentId)),
          ...patch,
          studentId,
          updatedAt: nowIso(),
        };
    this.profiles.set(studentId, next);
    return { ...next };
  }

  async findProfileByIdentityKey(identityKey: string, excludeStudentId?: string): Promise<Profile | null> {
    if (!identityKey) return null;
    for (const p of this.profiles.values()) {
      if (p.identityKey === identityKey && p.studentId !== excludeStudentId) return { ...p };
    }
    return null;
  }

  // documents
  async createDocument(d: Omit<DocumentRow, "id" | "createdAt">): Promise<DocumentRow> {
    const row: DocumentRow = { ...d, id: randomUUID(), createdAt: nowIso() };
    this.documents.set(row.id, row);
    return { ...row };
  }

  async getDocument(id: string): Promise<DocumentRow | null> {
    const d = this.documents.get(id);
    return d ? { ...d } : null;
  }

  async listDocuments(studentId: string): Promise<DocumentRow[]> {
    return desc([...this.documents.values()].filter((d) => d.studentId === studentId)).map((d) => ({ ...d }));
  }

  async deleteDocument(id: string): Promise<void> {
    this.documents.delete(id);
  }

  async findDocumentBySha256(sha256: string, excludeStudentId?: string): Promise<DocumentRow | null> {
    for (const d of this.documents.values()) {
      if (d.sha256 === sha256 && d.studentId !== excludeStudentId) return { ...d };
    }
    return null;
  }

  // applications
  async createApplication(a: Omit<Application, "id" | "createdAt" | "updatedAt">): Promise<Application> {
    const t = nowIso();
    const row: Application = { ...a, id: randomUUID(), createdAt: t, updatedAt: t };
    this.applications.set(row.id, row);
    return { ...row };
  }

  async getApplication(id: string): Promise<Application | null> {
    const a = this.applications.get(id);
    return a ? { ...a } : null;
  }

  async listApplications(studentId: string): Promise<Application[]> {
    return desc([...this.applications.values()].filter((a) => a.studentId === studentId)).map((a) => ({ ...a }));
  }

  async updateApplication(id: string, patch: Partial<Application>): Promise<Application | null> {
    const a = this.applications.get(id);
    if (!a) return null;
    const next = { ...a, ...patch, updatedAt: nowIso() };
    this.applications.set(id, next);
    return { ...next };
  }

  async findActiveApplication(studentId: string, opportunityId: string): Promise<Application | null> {
    for (const a of this.applications.values()) {
      if (a.studentId === studentId && a.opportunityId === opportunityId && a.status !== "Cancelled") {
        return { ...a };
      }
    }
    return null;
  }

  // payments
  async createPayment(p: Omit<Payment, "id" | "createdAt" | "updatedAt">): Promise<Payment> {
    const t = nowIso();
    const row: Payment = { ...p, id: randomUUID(), createdAt: t, updatedAt: t };
    this.payments.set(row.id, row);
    return { ...row };
  }

  async getPayment(id: string): Promise<Payment | null> {
    const p = this.payments.get(id);
    return p ? { ...p } : null;
  }

  async listPayments(studentId: string): Promise<Payment[]> {
    return desc([...this.payments.values()].filter((p) => p.studentId === studentId)).map((p) => ({ ...p }));
  }

  async listAllPayments(): Promise<Payment[]> {
    return desc([...this.payments.values()]).map((p) => ({ ...p }));
  }

  async updatePayment(id: string, patch: Partial<Payment>): Promise<Payment | null> {
    const p = this.payments.get(id);
    if (!p) return null;
    const next = { ...p, ...patch, updatedAt: nowIso() };
    this.payments.set(id, next);
    return { ...next };
  }

  async addPaymentEvent(paymentId: string, eventType: string, payload: Record<string, unknown>): Promise<PaymentEvent> {
    const e: PaymentEvent = { id: randomUUID(), paymentId, eventType, payload, createdAt: nowIso() };
    this.paymentEvents.push(e);
    return { ...e };
  }

  // authorizations / cases / notifications / tickets
  async addUserAuthorization(a: Omit<UserAuthorization, "id" | "createdAt" | "updatedAt">): Promise<UserAuthorization> {
    const t = nowIso();
    const row: UserAuthorization = { ...a, id: randomUUID(), createdAt: t, updatedAt: t };
    this.authorizations.push(row);
    return { ...row };
  }

  async createDuplicateCase(c: Omit<DuplicateCase, "id" | "createdAt">): Promise<DuplicateCase> {
    const row: DuplicateCase = { ...c, id: randomUUID(), createdAt: nowIso() };
    this.duplicateCases.set(row.id, row);
    return { ...row };
  }

  async getDuplicateCase(id: string): Promise<DuplicateCase | null> {
    const c = this.duplicateCases.get(id);
    return c ? { ...c } : null;
  }

  async listDuplicateCases(): Promise<DuplicateCase[]> {
    return desc([...this.duplicateCases.values()]).map((c) => ({ ...c }));
  }

  async updateDuplicateCase(id: string, patch: Partial<DuplicateCase>): Promise<DuplicateCase | null> {
    const c = this.duplicateCases.get(id);
    if (!c) return null;
    const next = { ...c, ...patch };
    this.duplicateCases.set(id, next);
    return { ...next };
  }

  async createNotification(studentId: string, title: string, body: string): Promise<NotificationRow> {
    const n: NotificationRow = { id: randomUUID(), studentId, title, body, createdAt: nowIso() };
    this.notifications.push(n);
    return { ...n };
  }

  async listNotifications(studentId: string, limit = 50): Promise<NotificationRow[]> {
    return desc(this.notifications.filter((n) => n.studentId === studentId))
      .slice(0, limit)
      .map((n) => ({ ...n }));
  }

  async createTicket(t: Omit<SupportTicket, "id" | "createdAt">): Promise<SupportTicket> {
    const row: SupportTicket = { ...t, id: randomUUID(), createdAt: nowIso() };
    this.tickets.set(row.id, row);
    return { ...row };
  }

  async listTickets(studentId: string): Promise<SupportTicket[]> {
    return desc([...this.tickets.values()].filter((t) => t.studentId === studentId)).map((t) => ({ ...t }));
  }

  async listAllTickets(): Promise<SupportTicket[]> {
    return desc([...this.tickets.values()]).map((t) => ({ ...t }));
  }

  async listAllStudents(): Promise<Student[]> {
    return [...this.students.values()].map((s) => ({ ...s }));
  }

  // storage
  async uploadObject(storagePath: string, bytes: Buffer): Promise<void> {
    this.objects.set(storagePath, Buffer.from(bytes));
  }

  async deleteObject(storagePath: string): Promise<void> {
    this.objects.delete(storagePath);
  }

  async createSignedUrl(storagePath: string, expiresInSeconds: number): Promise<string> {
    const sig = randomUUID().replace(/-/g, "");
    this.sigTokens.set(sig, { storagePath, expiresAt: Date.now() + expiresInSeconds * 1000 });
    // Relative URL served by the vault download-content route.
    return `/api/vault/documents/content?sig=${sig}`;
  }

  /** Test/route helper: resolve a signed download token to its object. */
  resolveSig(sig: string): { storagePath: string; bytes: Buffer } | null {
    const entry = this.sigTokens.get(sig);
    if (!entry || entry.expiresAt < Date.now()) return null;
    const bytes = this.objects.get(entry.storagePath);
    if (!bytes) return null;
    return { storagePath: entry.storagePath, bytes };
  }

  /** Test helper: how many stored objects exist. */
  objectCount(): number {
    return this.objects.size;
  }
}
