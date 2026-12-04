/**
 * Store types + interface.
 *
 * The task data model (authoritative for this backend) uses these tables:
 * students, profiles, documents, applications, payments, payment_events,
 * user_authorizations, duplicate_cases, notifications, support_tickets.
 * NOTE: rebuild-spec §3 named them differently (student_profiles,
 * student_documents, ...). Those spec tables are NOT created anywhere:
 * migrations 0001-0004 (fixed 4 Dec 2026) define exactly these 10 tables,
 * once, with status values matching the unions below. See
 * supabase/README.md for the reconciliation note.
 */

export type Role = "student" | "admin";
export type AccountStatus = "active" | "blocked";
export type ApplicationStatus =
  | "Draft"
  | "Eligibility review"
  | "Payment required"
  | "Queued"
  | "Awaiting student action"
  | "Submitted"
  | "Cancelled";
export type PaymentStatus =
  | "Payment required"
  | "Pending"
  | "Verified"
  | "Failed"
  | "Cancelled"
  | "Refunded";
export type PaymentProvider = "manual" | "jazzcash";

export interface Student {
  id: string;
  email: string;
  fullName: string;
  /** bcrypt hash. Legacy SHA-256(salt:password) hashes are migrated on login. */
  passwordHash: string;
  /** Legacy SHA-256 salt; empty for bcrypt accounts. */
  salt: string;
  role: Role;
  status: AccountStatus;
  freeCreditUsed: number;
  emailVerified: number;
  verifyCode: string | null;
  resetCode: string | null;
  sessionToken: string | null;
  /** ISO timestamp; null = no live session. Sessions expire (fix vs applyra-2). */
  sessionExpiresAt: string | null;
  createdAt: string;
}

export interface Profile {
  studentId: string;
  dob: string | null;
  nationality: string | null;
  countryResidence: string | null;
  phone: string | null;
  cnic: string | null;
  passport: string | null;
  address: string | null;
  currentUniversity: string | null;
  degree: string | null;
  major: string | null;
  semester: string | null;
  cgpa: string | null;
  graduationYear: string | null;
  achievements: string | null;
  languageTest: string | null;
  languageScore: string | null;
  incomeRange: string | null;
  sponsor: string | null;
  /** normalised passport || normalised CNIC, for duplicate detection. */
  identityKey: string | null;
  updatedAt: string;
}

export const PROFILE_FIELDS = [
  "dob",
  "nationality",
  "countryResidence",
  "phone",
  "cnic",
  "passport",
  "address",
  "currentUniversity",
  "degree",
  "major",
  "semester",
  "cgpa",
  "graduationYear",
  "achievements",
  "languageTest",
  "languageScore",
  "incomeRange",
  "sponsor",
] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

export interface DocumentRow {
  id: string;
  studentId: string;
  category: string;
  docType: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  sha256: string;
  status: string; // always 'Verified' on upload
  createdAt: string;
}

export interface Application {
  id: string;
  studentId: string;
  opportunityId: string;
  opportunityName: string;
  country: string;
  status: ApplicationStatus;
  stage: number; // server cap 7 (see ENDPOINTS.md — client lists 10 stages)
  usesFreeCredit: boolean;
  authorizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Payment {
  id: string;
  studentId: string;
  applicationId: string;
  amount: string; // '9.99'
  currency: string; // 'USD'
  status: PaymentStatus;
  provider: PaymentProvider;
  txnRef: string | null;
  amountPkr: number | null;
  gatewayStatus: string;
  gatewayFeePkr: number | null;
  netSettlementPkr: number | null;
  settlementStatus: string; // default 'Not started'
  createdAt: string;
  updatedAt: string;
}

export interface PaymentEvent {
  id: string;
  paymentId: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface UserAuthorization {
  id: string;
  studentId: string;
  status: string; // 'active' | 'blocked_duplicate' | 'pending_review'
  reason: string;
  duplicateOfStudentId: string | null;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DuplicateCase {
  id: string;
  studentId: string;
  duplicateOfStudentId: string | null;
  identityKey: string | null;
  reason: string; // 'duplicate_passport' | 'duplicate_cnic' | 'duplicate_document'
  status: string; // 'Open' | 'Resolved'
  createdAt: string;
}

export interface NotificationRow {
  id: string;
  studentId: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  studentId: string;
  subject: string;
  message: string;
  status: string; // 'Open' | ...
  createdAt: string;
}

/** Public shape of a student — never includes hashes, salts or codes. */
export function publicStudent(s: Student): Record<string, unknown> {
  return {
    id: s.id,
    email: s.email,
    fullName: s.fullName,
    role: s.role,
    status: s.status,
    freeCreditUsed: s.freeCreditUsed,
    emailVerified: s.emailVerified,
    createdAt: s.createdAt,
  };
}

export interface Store {
  readonly kind: "memory" | "supabase";

  // students
  countStudents(): Promise<number>;
  createStudent(s: Omit<Student, "id" | "createdAt">): Promise<Student>;
  getStudentById(id: string): Promise<Student | null>;
  getStudentByEmail(email: string): Promise<Student | null>;
  getStudentBySessionToken(token: string): Promise<Student | null>;
  updateStudent(id: string, patch: Partial<Student>): Promise<Student | null>;

  // profiles
  createEmptyProfile(studentId: string): Promise<Profile>;
  getProfile(studentId: string): Promise<Profile | null>;
  upsertProfile(studentId: string, patch: Partial<Profile>): Promise<Profile>;
  findProfileByIdentityKey(identityKey: string, excludeStudentId?: string): Promise<Profile | null>;

  // documents
  createDocument(d: Omit<DocumentRow, "id" | "createdAt">): Promise<DocumentRow>;
  getDocument(id: string): Promise<DocumentRow | null>;
  listDocuments(studentId: string): Promise<DocumentRow[]>;
  deleteDocument(id: string): Promise<void>;
  findDocumentBySha256(sha256: string, excludeStudentId?: string): Promise<DocumentRow | null>;

  // applications
  createApplication(a: Omit<Application, "id" | "createdAt" | "updatedAt">): Promise<Application>;
  getApplication(id: string): Promise<Application | null>;
  listApplications(studentId: string): Promise<Application[]>;
  updateApplication(id: string, patch: Partial<Application>): Promise<Application | null>;
  findActiveApplication(studentId: string, opportunityId: string): Promise<Application | null>;

  // payments
  createPayment(p: Omit<Payment, "id" | "createdAt" | "updatedAt">): Promise<Payment>;
  getPayment(id: string): Promise<Payment | null>;
  listPayments(studentId: string): Promise<Payment[]>;
  listAllPayments(): Promise<Payment[]>;
  updatePayment(id: string, patch: Partial<Payment>): Promise<Payment | null>;
  addPaymentEvent(paymentId: string, eventType: string, payload: Record<string, unknown>): Promise<PaymentEvent>;

  // authorizations / duplicate cases / notifications / tickets
  addUserAuthorization(a: Omit<UserAuthorization, "id" | "createdAt" | "updatedAt">): Promise<UserAuthorization>;
  createDuplicateCase(c: Omit<DuplicateCase, "id" | "createdAt">): Promise<DuplicateCase>;
  getDuplicateCase(id: string): Promise<DuplicateCase | null>;
  listDuplicateCases(): Promise<DuplicateCase[]>;
  updateDuplicateCase(id: string, patch: Partial<DuplicateCase>): Promise<DuplicateCase | null>;
  createNotification(studentId: string, title: string, body: string): Promise<NotificationRow>;
  listNotifications(studentId: string, limit?: number): Promise<NotificationRow[]>;
  createTicket(t: Omit<SupportTicket, "id" | "createdAt">): Promise<SupportTicket>;
  listTickets(studentId: string): Promise<SupportTicket[]>;
  listAllTickets(): Promise<SupportTicket[]>;
  listAllStudents(): Promise<Student[]>;

  // storage (private bucket `student-documents`)
  uploadObject(storagePath: string, bytes: Buffer, mimeType: string): Promise<void>;
  deleteObject(storagePath: string): Promise<void>;
  /** Short-lived signed download URL for a storage path. */
  createSignedUrl(storagePath: string, expiresInSeconds: number): Promise<string>;
}
