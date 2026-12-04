# Applyra — Supabase Database Layer

**Status: AUTHORED ONLY — these migrations have NOT been applied to the live
Supabase project.** Applying them needs a human with real Supabase access
(project `applyra`, ref `yruoqrkmnibaqmpfuyiw`). No keys are stored here and
none were used. Do not claim the database is live until the verification
queries below have actually been run against the project.

## Fix applied 4 Dec 2026 — read this first

The original `0001`–`0005` set had a fatal collision: `0002`/`0003` created
spec tables (`applications`, `payments`, `payment_events`,
`user_authorizations`) with lowercase status CHECKs and different columns,
while `0005` re-created the same names with the shapes the server actually
uses. `CREATE TABLE IF NOT EXISTS` meant `0002`/`0003` won and `0005` was
silently skipped — the server would have failed at runtime. The set in this
folder is now **one canonical schema, defined once**:

| File | Contents |
|---|---|
| `migrations/0001_profiles_documents.sql` | `set_updated_at()`, `students` (+ `auth_user_id` link), `profiles` (all 18 fields), `documents` |
| `migrations/0002_applications_payments.sql` | `applications` (stage 0–7, capitalised statuses), `payments` (incl. JazzCash fields), `payment_events` |
| `migrations/0003_authorizations_rls.sql` | `user_authorizations`, `duplicate_cases`, `notifications`, `support_tickets` + **all** RLS policies |
| `migrations/0004_storage_buckets.sql` | Private bucket `student-documents` + storage-object policies |
| `migrations/0006_grants.sql` | Table privileges: `service_role` ALL + `authenticated` CRUD on all tables in `public`, + default privileges for future tables (raw-DDL tables are owned by `postgres` and get NO grants by default — without this, every query fails `42501 permission denied`) |
| `MIGRATION.md` | Data-migration note: SQLite → Postgres mapping |

There is no `0005` any more, and the rebuild-spec tables
`student_profiles` / `student_documents` are **not created anywhere** — the
server never reads them. Do NOT also apply the old `20261204*.sql` files
from the artifact space copy; they would conflict with this set.

Status values in the migrations match the server exactly
(`server/src/store/types.ts`): applications `Draft` / `Eligibility review` /
`Payment required` / `Queued` / `Awaiting student action` / `Submitted` /
`Cancelled`, stage 0–7; payments `Payment required` / `Pending` /
`Verified` / `Failed` / `Cancelled` / `Refunded`.

## Schema summary (10 tables)

- **`students`** — uuid PK (server-generated, NOT an Auth id); `auth_user_id`
  uuid unique → `auth.users(id)`, nullable (the link RLS policies use);
  `email` unique; `password_hash` + `salt` (bcrypt, legacy SHA-256 migrated
  on login); `role` student/admin; `status` active/blocked;
  `free_credit_used` 0/1; `email_verified` 0/1; `verify_code`/`reset_code`;
  `session_token` unique; `session_expires_at`.
- **`profiles`** — PK `student_id` → students; the 18 profile fields
  (`dob`, `nationality`, `identity_key`, …); `identity_key` is the
  duplicate-identity detection surface.
- **`documents`** — uuid PK; `student_id` → students; `category`,
  `doc_type`, `file_name`, `mime_type`, `size_bytes`, `storage_path`
  (`<student-id>/<document-id>/<filename>`), `sha256`, `status` (`Verified`).
- **`applications`** — uuid PK; `student_id` → students; `opportunity_id`,
  `opportunity_name`, `country`; `status` CHECK (capitalised, see above);
  `stage` int CHECK 0–7; `uses_free_credit`; `authorized_at`.
- **`payments`** — uuid PK; `student_id` → students; `application_id` →
  applications (NOT NULL UNIQUE — one payment row per application, retry
  reuses it); `amount` numeric; `currency`; `status` CHECK (capitalised);
  `provider` manual/jazzcash; `txn_ref` unique; `amount_pkr`,
  `gateway_status`, `gateway_fee_pkr`, `net_settlement_pkr`,
  `settlement_status`.
- **`payment_events`** — uuid PK; `payment_id` → payments; `event_type`
  free text; `payload` jsonb (raw gateway response, server-side only).
- **`user_authorizations`** — uuid PK; `student_id` → students; `status`
  `active`/`blocked_duplicate`/`pending_review`; `reason`;
  `duplicate_of_student_id`; `reviewed_by`.
- **`duplicate_cases`** — uuid PK; `student_id` → students; `reason`;
  `status` `Open`/`Resolved`.
- **`notifications`**, **`support_tickets`** — uuid PK; `student_id` →
  students; title/body / subject/message; `status` (`Open` for tickets).

All tables start **empty** in production — no seed data, no demo payments.

## RLS policy list (all `to authenticated`; `anon` gets nothing)

Ownership is checked through `students.auth_user_id = auth.uid()`. The
server uses the service-role key (bypasses RLS by design); these policies
are defence-in-depth for direct client access. A student row with no
linked Auth user matches no policy — direct access is denied by default.

| Table | Policies | Effect |
|---|---|---|
| `students` | `own student row` (select) | `auth_user_id = auth.uid()` |
| `profiles` | `own profile` (all) | via linked student row |
| `documents` | `own documents` (all) | via linked student row |
| `applications` | `own applications` (all) | via linked student row |
| `payments` | `own payments read` (select only) | No UPDATE for authenticated — status changes are server-only |
| `payment_events` | `own payment events read` (select only) | Via parent payment |
| `user_authorizations` | `own authorizations read` (select only) | Blocking is server-only |
| `duplicate_cases` | `own duplicate cases read` (select only) | Review is server-only |
| `notifications` | `own notifications read` (select only) | |
| `support_tickets` | `own tickets` (all) | via linked student row |
| `storage.objects` | `storage_documents_select/insert/update/delete_own` | Bucket `student-documents` + first path segment belongs to a student whose `auth_user_id = auth.uid()` |

**Super Admin access is server-side only** — service-role client + a server
check that the session user's email is `zaynfaisalzf@gmail.com`. There is
no client RLS bypass and no policy keyed on the owner email.

## Storage

Bucket **`student-documents`**, `public = false`. Object paths
`<student-id>/<document-id>/<filename>`. Downloads via **signed URLs
generated server-side with short expiry only** — never public URLs.

## Auth model — no Supabase Auth redirect URL is needed

The server does **not** use Supabase Auth for sessions: email/password
accounts live in `students` (custom session tokens) and Google sign-in is
an ID-token flow verified server-side against Google tokeninfo
(`POST /api/auth/google/login`). There is **no `/auth/callback` route** in
the server or client, and no Supabase Auth client. Do NOT add a fictional
`/auth/callback` redirect URL to Supabase or Google — the Supabase Site
URL is still set to the production domain for email links, but no Auth
callback path exists to allow-list. If Supabase Auth is adopted later,
`students.auth_user_id` is the linkage column to use.

## How to apply (human step — needs real Supabase credentials)

```bash
# 1. Install the Supabase CLI if needed, then link the existing project.
#    Requires a Supabase access token / login (npx supabase login).
supabase link --project-ref yruoqrkmnibaqmpfuyiw

# 2. From the portable project root (this folder's parent):
#    supabase/migrations/0001-0004 are picked up in filename order.
supabase db push

# Alternative without the CLI: Supabase Dashboard → SQL Editor → paste each
# file 0001 → 0004 in order → Run.
```

## Verification SQL (run in the SQL Editor after applying)

```sql
-- 1. All ten tables exist
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in ('students','profiles','documents','applications',
                     'payments','payment_events','user_authorizations',
                     'duplicate_cases','notifications','support_tickets')
order by table_name;

-- 2. RLS is ON on every table (all ten must return true)
select schemaname, tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('students','profiles','documents','applications',
                    'payments','payment_events','user_authorizations',
                    'duplicate_cases','notifications','support_tickets')
order by tablename;

-- 3. Policies present (expect 1 on students, 1 on profiles, 1 on
--    documents, 1 on applications, 1 on payments, 1 on payment_events,
--    1 on user_authorizations, 1 on duplicate_cases, 1 on notifications,
--    1 on support_tickets = 10 table policies)
select schemaname, tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- 4. Storage bucket is private and its policies exist
select id, name, public from storage.buckets where id = 'student-documents';
select policyname, cmd from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname like 'storage_documents_%' order by policyname;

-- 5. Tables start empty (all must return 0 before any import)
select 'students' as t, count(*) from students union all
select 'profiles', count(*) from profiles union all
select 'documents', count(*) from documents union all
select 'applications', count(*) from applications union all
select 'payments', count(*) from payments union all
select 'payment_events', count(*) from payment_events union all
select 'user_authorizations', count(*) from user_authorizations union all
select 'duplicate_cases', count(*) from duplicate_cases union all
select 'notifications', count(*) from notifications union all
select 'support_tickets', count(*) from support_tickets;

-- 6. Status CHECKs match the server (capitalised values)
select conname, pg_get_constraintdef(oid)
from pg_constraint
where conrelid in ('public.applications'::regclass, 'public.payments'::regclass)
  and contype = 'c';
```

Expected: 10 tables, `rowsecurity = true` on all 10, 10 table policies +
4 storage policies, bucket `public = false`, all counts 0 before import.

## Blocked / not done here

- **Migrations are NOT applied.** No Supabase access token, anon key, or
  service-role key was available to this task, and none was invented.
  A human must run `supabase link` + `supabase db push` (or the SQL
  Editor) with real credentials.
- **No data import performed** — see `MIGRATION.md` for the steps; the
  single live student is imported into `students`/`profiles` (passwords
  are never migrated — the student resets via the app's reset flow).
- **Google Login is NOT marked active** and JazzCash stays **sandbox-only**;
  both need real-browser verification in a later step.
