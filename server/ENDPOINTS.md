# Applyra Express Backend — Endpoint Map (36 actions)

**Count: 36, not 37.** Inspection of applyra-2 found **36** `defineAction`
handlers. All 36 are ported below, one secure REST endpoint each.
The brief's section labels sum to 38 only because two labels miscount:
*PROFILE/VAULT* is labelled "(5)" but names 4 actions — the 5th is the
**new** `GET /vault/documents/:id/download` route (no download existed
in applyra-2), so the section has 5 routes but only 4 ported actions.
*ADMIN* is labelled "(7)" but names only 6 actions. Named actions:
8 + 3 + 4 + 6 + 5 + 4 + 6 = **36**. Total routes served: 37
(36 ported + 1 new download).

Auth: `Authorization: Bearer <token>` header, or `{ "token": ... }` in
the JSON body. All protected routes return 401 without a valid,
unexpired token; blocked accounts get 403 on mutations; admin routes
return 403 for non-admins. Validation failures return 400
`{ error: "validation_error", details }`.

## 1. Auth (8) — `src/routes/auth.ts`

| Action | Method + Path | Inputs | Outputs |
|---|---|---|---|
| register | POST `/api/auth/register` | fullName 2–80, email, password 6–100 | 201 `{ token, student }`; first-ever account gets role `admin`; creates empty profile + welcome notification; 6-digit `verifyCode` stored, **never returned** |
| verifyEmail | POST `/api/auth/verify-email` | email, code (6 digits) | `{ token, student }` — a correct code also issues a fresh session; wrong code → 400 |
| resendVerification | POST `/api/auth/resend-verification` | email | `{ ok: true }` always (never reveals whether the email exists); regenerates code |
| login | POST `/api/auth/login` | email, password | `{ token, student }`; blocked → 403; wrong password → 401; legacy SHA-256 hash transparently re-hashed to bcrypt on success |
| logout | POST `/api/auth/logout` | token | `{ ok: true }`; clears session token + expiry |
| requestPasswordReset | POST `/api/auth/request-password-reset` | email | `{ ok: true }` always; stores 6-digit `resetCode`, never returned |
| resetPassword | POST `/api/auth/reset-password` | email, code, newPassword 6–100 | `{ ok: true }`; rotates hash, clears `resetCode` and session token |
| getSession | POST `/api/auth/session` | token | `{ student, profile, counts: { documents, verifiedDocuments, applications, submitted, inProgress, pendingPayments, notifications } }` |

## 2. Google (3) — `src/routes/google.ts`

| Action | Method + Path | Inputs | Outputs |
|---|---|---|---|
| getGoogleConfig | GET `/api/google/config` | — | `{ configured, clientId }` — public Client ID only, never a secret |
| googleLogin | POST `/api/google/login` | idToken 10–4096 | Verifies via Google tokeninfo (`aud` == clientId, `iss` accounts.google.com, not expired, `email_verified`); find-or-create by verified email; blocked stays blocked; new account `emailVerified=1`; `{ token, student }` |
| googleAuthReport | POST `/api/google/auth-report` | token (admin-only) | `{ status: "not_active", configured, consentScreenStatus: "Testing (unpublished)", tests[8], activationSteps[] }` — **never marks ACTIVE**; tests 1, 2, 6 are `not_run` until a real browser login |

## 3. Profile / Vault (4 ported + 1 new) — `src/routes/vault.ts`

| Action | Method + Path | Inputs | Outputs |
|---|---|---|---|
| saveProfile | POST `/api/vault/profile` | token, profile (18 fields: dob, nationality, countryResidence, phone, cnic, passport, address, currentUniversity, degree, major, semester, cgpa, graduationYear, achievements, languageTest, languageScore, incomeRange, sponsor) | `{ ok, blocked, message }`; `identityKey = normId(passport) \|\| normId(cnic)` (lowercase, strip non-alnum); match on another account → direct block (see below) |
| uploadDocument | POST `/api/vault/documents/upload` | token, category, docType, fileName, mimeType, dataBase64 (max 8,000,000 chars) | `{ ok, blocked, message, documentId }`; rejects empty / >5,500,000 bytes; SHA-256 fingerprint; byte-identical file in another account (except Sponsor letter / Bank statement / Income certificate / Financial support document) → direct block; stored in private bucket `student-documents` at `<uid>/<document-id>/<filename>`; status always `Verified` |
| listDocuments | GET `/api/vault/documents` | token (header) | `{ documents[] }` own docs, newest first |
| deleteDocument | DELETE `/api/vault/documents/:id` | token (header) | `{ ok: true }`; deletes storage object + row, own-only (404 otherwise) |
| *(new)* download | GET `/api/vault/documents/:id/download` | token (header) | `{ url, expiresInSeconds: 300, fileName }` — signed URL, own-only; **no download existed in applyra-2** |

**Direct block (`blockForDuplicate`, `src/errors.ts`):** `status=blocked`,
`freeCreditUsed=1`, `sessionToken=null`, a `duplicate_cases` row, a
`user_authorizations` row (`blocked_duplicate`), and a notification.

## 4. Eligibility / Applications / Workspace (6) — `src/routes/applications.ts`

| Action | Method + Path | Inputs | Outputs |
|---|---|---|---|
| checkEligibility | POST `/api/applications/check-eligibility` | token, opportunityName, minCgpa (nullable 0–4), degreeLevels[], requiredDocTypes[], languageRequired | `{ verdict: Eligible \| Missing information \| Not eligible, checks[] }`; CGPA via `parseFloat`; degree substring match; required docs must be status `Verified`; language test != `none` |
| createApplication | POST `/api/applications` | token, opportunityId, opportunityName, country | 201 `{ applicationId, usesFreeCredit, status }`; duplicate non-Cancelled application for same opportunityId → 409; first app free (`freeCreditUsed` 0→1, status `Eligibility review`); later apps create a payments row $9.99/USD, status `Payment required` (1 payment per application, UNIQUE `application_id`) |
| listApplications | GET `/api/applications` | token (header) | `{ applications[] }` own apps, newest first |
| authorizeApplication | POST `/api/applications/authorize` | token, applicationId | `{ ok, status, stage }`; refuses `Payment required` (402) and `Cancelled` (409); sets `Queued`, `stage >= 2`, `authorizedAt` |
| advanceWorkspace | POST `/api/applications/advance` | token, applicationId | `{ stage, status }`; refuses Cancelled / Payment required / Draft / Eligibility review; `stage = min(stage+1, 7)`; at 7 status `Awaiting student action` + notification; **never Submitted** |
| stopAi | POST `/api/applications/stop-ai` | token, applicationId | `{ ok, status: "Cancelled" }` |

## 5. Payments / JazzCash (5) — `src/routes/payments.ts`

| Action | Method + Path | Inputs | Outputs |
|---|---|---|---|
| listPayments | GET `/api/payments` | token (header) | `{ freeCreditAvailable, payments[] }` |
| getPaymentConfig | POST `/api/payments/config` | token | `{ mode, configured, liveEnabled, feePkr, feeUsd: "9.99" }`; default `feePkr` 2800 from `JAZZCASH_FEE_PKR` |
| startJazzCashCheckout | POST `/api/payments/jazzcash/start` | token, paymentId | `{ ok, checkoutReady, txnRef, amountPkr, message, redirectUrl }`; refuses Verified/Refunded; `txnRef = APPLYRA-<paymentId>-<5 random hex>`; **reuses the same payment row + txnRef on retry**; if unconfigured records txnRef/amountPkr, `gatewayStatus = "Not started — gateway not configured"`, stays `Payment required` |
| verifyJazzCashReturn | POST `/api/payments/jazzcash/verify-return` | token, paymentId, claimedStatus | `{ ok, verified, status, message }`; **browser claim never trusted** — requires server-side inquiry answered, code `000`, amount paisa == `feePkr*100` and txnRef match → Verified + application `Eligibility review` + settlement `Awaiting settlement`; code `000` with mismatch → held for admin review (status `Pending`); other codes → Failed, except `121` → Pending |
| cancelJazzCashPayment | POST `/api/payments/jazzcash/cancel` | token, paymentId | `{ ok, status: "Cancelled" }`; not if Verified (409) |

## 6. Notifications / Support / Export (4) — `src/routes/support.ts`

| Action | Method + Path | Inputs | Outputs |
|---|---|---|---|
| listNotifications | GET `/api/support/notifications` | token (header) | `{ notifications[] }` own, newest first, limit 50 |
| createTicket | POST `/api/support/tickets` | token, subject 3–120, message 5–2000 | 201 `{ ok: true, ticketId }` |
| listTickets | GET `/api/support/tickets` | token (header) | `{ tickets[] }` own |
| exportData | POST `/api/support/export` | token | JSON of account / profile / documents (docType, fileName, status, sha256 only) / applications / payments — **no document bytes, no passwords/hashes** |

## 7. Admin (6) — `src/routes/admin.ts`, all `role == "admin"`

| Action | Method + Path | Inputs | Outputs |
|---|---|---|---|
| adminOverview | POST `/api/admin/overview` | token | `{ students[], duplicateCases[], payments[] (+studentId), tickets[] (metadata only) }` |
| adminVerifyPayment | POST `/api/admin/verify-payment` | token, paymentId | `{ ok, status: "Verified" }` + application → `Eligibility review` |
| adminRecordSettlement | POST `/api/admin/record-settlement` | token, paymentId, gatewayFeePkr, netSettlementPkr, settlementStatus | Only if Verified (else 409); numeric fee/net; figures from real JazzCash reports only |
| adminRefundPayment | POST `/api/admin/refund-payment` | token, paymentId | Only if Verified (else 409); status `Refunded` + application back to `Payment required` |
| adminResolveCase | POST `/api/admin/resolve-case` | token, caseId, unblock | Case `Resolved`; if unblock, account restored (`status` active, `freeCreditUsed` 0) + notification; else block upheld |
| supabaseReport | POST `/api/admin/supabase-report` | token | `{ connected, urlConfigured, anonKeyConfigured, serviceKeyConfigured, migrationFiles[], remainingSteps[] }` — env **presence only, never values** |

## Source files

```
server/src/config/settings.ts        lazy env config (never throws; test overrides)
server/src/store/types.ts            entity types + Store interface + publicStudent()
server/src/store/memory.ts           in-memory store (tests + fallback)
server/src/store/supabase.ts         Supabase Postgres + Storage store (service-role)
server/src/store/index.ts            getStore()/setStore(); STORE=memory override
server/src/auth.ts                   bcrypt + legacy SHA-256 migration, tokens, normId, sha256
server/src/google.ts                 Google tokeninfo verification (injectable for tests)
server/src/payments/jazzcash.ts      signing, checkout payload, inquiry (payments worker)
server/src/payments/service.ts       gateway-callback orchestration (payments worker)
server/src/payments/routes.ts        gateway router: callback/checkout-form/status (payments worker)
server/src/validation.ts             Zod schemas for every action
server/src/errors.ts                 ApiError, auth guards, blockForDuplicate()
server/src/routes/auth.ts            8 auth actions
server/src/routes/google.ts          3 Google actions
server/src/routes/vault.ts           profile + documents + new signed-URL download
server/src/routes/applications.ts    eligibility + applications + workspace
server/src/routes/payments.ts        payments + JazzCash
server/src/routes/support.ts         notifications + tickets + export
server/src/routes/admin.ts           6 admin actions
server/src/routes/api.ts             mounts all routers under /api
server/tests/api.test.ts             36 automated tests (node:test) — this backend's routes
server/tests/jazzcash.test.ts       payments worker's signing/inquiry tests
server/tests/gateway.test.ts        payments worker's callback/form/status/handoff tests
server/ENDPOINTS.md                  this file
supabase/migrations/0001-0004.sql              canonical 10-table schema + FKs + indexes + RLS (fixed 4 Dec 2026)
```

Scaffold changes (minimal, noted for the scaffold owner): `src/index.ts`
JSON body cap raised 1 MB → 10 MB (base64 uploads of ~5.5 MB decode to
~7.4 MB of base64); inline error handler replaced with the shared
`errorHandler` so `ApiError` statuses survive. `package.json`: added
`bcryptjs` dependency and `npm test` script (`tsx --test tests/*.test.ts`).

## Deliberate fixes (vs applyra-2)

1. **Passwords: bcrypt, not SHA-256(salt:password).** New hashes are
   bcrypt (10 rounds). Legacy hashes still verify on login and are
   transparently re-hashed to bcrypt, salt cleared (migration path,
   tested).
2. **Sessions expire.** Default 30 days (`SESSION_TTL_DAYS`). applyra-2
   sessions never expired. Expired tokens return 401.
3. **Supabase Auth as session authority where possible.** The deployed
   app should use Supabase Auth email for verification/reset delivery
   (see mail gap below). This server keeps Applyra-issued bearer tokens
   as the API session mechanism so the duplicate-block / free-credit
   rules (which live in Applyra's own tables) work exactly as specified;
   tokens are stored server-side with expiry and are revocable on block
   and on password reset.
4. **Degree-matching precedence fixed.** The eligibility degree check is
   written with explicit parentheses and covered by a dedicated test
   (missing degree + required levels → `Missing information`, never a
   false `Eligible`). The suspected operator-precedence quirk from
   applyra-2 was NOT copied verbatim.
5. **Stage reconciliation: server caps at 7, client lists 10.**
   Decision: the server is authoritative for `stage` and caps at 7
   (`Awaiting student action`); `advanceWorkspace` never marks an
   application `Submitted`. Stages 8–10 (submission) do not exist
   server-side — the client must not display or fake them, and no
   submission endpoint is provided. If submission is later specified,
   add an explicit `submitApplication` action with its own checks
   rather than extending the stage counter.
6. **Mail transport (fixed 5 Dec 2026).** Verification and reset codes
   are emailed via Resend (`server/src/mail.ts`, `RESEND_API_KEY` +
   `EMAIL_FROM`; see `.env.example`). `register`, `resendVerification`
   and `requestPasswordReset` send the code after storing it; the send
   never throws and never fails the endpoint, and the code is never
   returned in an API response. Without a key the send is skipped and
   logged and auth works exactly as before. Resend only delivers from a
   verified sender domain (or `onboarding@resend.dev` for testing).
7. **JazzCash signing/verification is the payments worker's module**
   (`server/src/payments/jazzcash.ts` — request signing, hosted-checkout
   payload, server-side inquiry — plus `service.ts` callback
   orchestration and `routes.ts` gateway router, mounted at
   `/api/jazzcash`: POST `/callback`, GET `/checkout-form`,
   GET `/status/:txnRef`). The REST routes reuse it and never duplicate
   signing logic; txnRefs use the worker's `generateTxnRef`
   (`APPLYRA-<8 hex>-<16 hex>`). Until sandbox merchant credentials
   exist, checkout returns `checkoutReady: false` and verification
   reports the inquiry as unanswered — never a fake success. The
   worker's field names/hash orders are marked UNVERIFIED against
   JazzCash's official merchant docs and must be confirmed before the
   first sandbox payment is trusted.
8. **Data-model reconciliation (fixed 4 Dec 2026).** The task model
   (students, profiles, documents, applications, payments,
   payment_events, user_authorizations, duplicate_cases, notifications,
   support_tickets) is what the backend implements; migrations
   `0001`–`0004` now define exactly those 10 tables, once, with status
   values matching the server. The spec §3 tables (student_profiles,
   student_documents, …) are NOT created anywhere — the old 0002/0003
   spec tables and the old 0005 collided (CREATE TABLE IF NOT EXISTS
   silently skipped 0005), so they were removed, not merged.
9. **Google Login is never marked ACTIVE by code.** `googleAuthReport`
   reports tests 1, 2, 6 as `not_run` until a real browser login passes
   them; Testing consent screen + origins are operator blockers.

## Tests — what ran, against what

**Ran:** `npm test` (node:test via tsx) — **74 tests, 74 pass, 0 fail**
(9 suites): 36 in `tests/api.test.ts` (this backend's routes) + 38 in
the payments worker's `tests/jazzcash.test.ts` / `tests/gateway.test.ts`
(signing, inquiry, gateway callback/form/status, handoff). `npx tsc -p
tsconfig.json` — clean. Live smoke test of the built server (`node
dist/index.js`, `STORE=memory`): register returns token+student,
`/api/google/config` returns the public client ID.

**What the tests ran against:** the **in-memory store only**. No live
Supabase is reachable from this environment (no keys in env), so
**nothing was tested against the real Supabase project**. The
`SupabaseStore` is type-checked and follows the same `Store`
interface, but its live behaviour (including migrations 0001-0004 and RLS)
is **unverified until keys are provided and the migration is applied**.

Coverage includes: register/login/wrong-password, blocked login,
duplicate passport/CNIC block + free-credit revoke + session kill,
duplicate document block (+ exempt doc types allowed), isolation
(B cannot read A's docs/apps/payments, download/delete 404),
protected routes without token (401), invalid Google token rejection,
Google find-or-create (same account on second login), JazzCash
fake-success rejection, amount-mismatch hold, code-121 Pending,
code-000 match → Verified + application unlocked, checkout retry
idempotency (same txnRef), admin-only enforcement, admin
verify/settle/refund/resolve flows, export excludes secrets,
eligibility precedence tests, workspace stage cap at 7 / never
Submitted, session expiry, legacy SHA-256 → bcrypt migration,
ticket validation.

**Not covered / still open:**
- Live Supabase: apply migrations `0001`-`0004`, set env vars, re-run a live
  smoke test (register → profile → upload → application → payment).
- JazzCash: sandbox merchant credentials not supplied; the payments
  worker's signing/inquiry module has now landed
  (`server/src/payments/jazzcash.ts` + `service.ts` + `routes.ts`,
  mounted at `/api/jazzcash`) and is wired into the REST routes, but
  its field names/hash orders are marked UNVERIFIED against JazzCash's
  official merchant docs — confirm before the first sandbox payment is
  trusted, and no sandbox transaction has been run yet.
- Google: real browser login (tests 1, 2, 6) — needs test users added
  on the Testing consent screen.
- Mail: Resend transport is wired (server/src/mail.ts); still needs a
  real RESEND_API_KEY set on Railway plus a verified sender domain
  (or onboarding@resend.dev for testing) before students receive codes.
