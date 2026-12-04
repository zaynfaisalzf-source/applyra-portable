# Applyra — Supabase Database Layer

**Status: AUTHORED ONLY — these migrations have NOT been applied to the live
Supabase project.** Applying them needs a human with real Supabase access
(project `applyra`, ref `yruoqrkmnibaqmpfuyiw`). No keys are stored here and
none were used. Do not claim the database is live until the verification
queries below have actually been run against the project.

## Files

| File | Contents |
|---|---|
| `migrations/0001_profiles_documents.sql` | `student_profiles`, `student_documents`, `set_updated_at()` trigger, idempotent `handle_new_auth_user()` trigger on `auth.users` |
| `migrations/0002_applications_payments.sql` | `applications` (stage 1–10, status `draft`/`in_progress`/`submitted`/`blocked`, `is_free_application`), `payments` (status `pending`/`verified`/`failed`/`refunded`, unique `jazzcash_txn_ref`), `payment_events` (append-only audit log) |
| `migrations/0003_authorizations_rls.sql` | `user_authorizations` (`active`/`blocked_duplicate`/`pending_review`) + **all** RLS policies |
| `migrations/0004_storage_buckets.sql` | Private bucket `student-documents` + storage-object policies scoped to `<uid>/…` |
| `MIGRATION.md` | Data-migration note: SQLite → Postgres mapping, integer-id → uuid, what starts empty |

These four files were **newly authored for this rebuild** from
`~/workspace/applyra/rebuild-spec.md` §3 and the live Drizzle/SQLite schema.
They do not copy the older `20261204000001_core_schema.sql` /
`20261204000002_private_storage.sql` files found in the local `applyra-2`
space copy (different filenames, different profile PK column, no
`payment_events`/`user_authorizations` in the older files). Apply only
`0001`–`0004` from this folder.

## Schema summary (six tables)

- **`student_profiles`** — `id` uuid PK = `auth.users(id)` on delete cascade;
  `email` unique; `passport_number` / `cnic_number` unique-when-present
  (partial unique indexes — the duplicate-identity detection surface);
  `full_name`, `phone`, `created_at`/`updated_at`.
- **`student_documents`** — uuid PK; `student_id` → profiles, cascade;
  `file_name`, `file_type`, `file_size_bytes`, `storage_path` (bucket path,
  never a public URL), `document_category`, `upload_status`
  (`uploading`/`ready`/`failed`).
- **`applications`** — uuid PK; `student_id` → profiles; `opportunity`;
  `stage` int CHECK 1–10; `status` CHECK
  `draft`/`in_progress`/`submitted`/`blocked`; `is_free_application`
  boolean (first application of a verified identity only).
- **`payments`** — uuid PK; `student_id` → profiles; `application_id` →
  applications (nullable, set null on delete); `amount` numeric(10,2);
  `currency` CHECK `USD`/`PKR`; `method` CHECK
  `jazzcash_card`/`jazzcash_wallet`; `jazzcash_txn_ref` unique; `status`
  CHECK `pending`/`verified`/`failed`/`refunded`.
- **`payment_events`** — uuid PK; `payment_id` → payments, cascade;
  `event_type` CHECK `initiated`/`callback_received`/`verified`/`failed`;
  `payload` jsonb (raw gateway response, server-side only).
- **`user_authorizations`** — uuid PK; `student_id` → profiles (unique, one
  row per student); `status` CHECK
  `active`/`blocked_duplicate`/`pending_review`; `reason`
  (`duplicate_passport`/`duplicate_cnic`); `duplicate_of_student_id` →
  profiles (nullable, the earlier account); `reviewed_by` (Super Admin
  email).

All tables start **empty** in production — no seed data, no demo payments.

## RLS policy list (all `authenticated` role; `anon` gets nothing)

| Table | Policy | Effect |
|---|---|---|
| `student_profiles` | `profiles_select_own` | SELECT where `id = auth.uid()` |
| `student_profiles` | `profiles_update_own` | UPDATE where `id = auth.uid()` |
| `student_profiles` | — (no INSERT policy) | INSERT server-side only (auth trigger / callback route) |
| `student_documents` | `documents_select/insert/update/delete_own` | All ops where `student_id = auth.uid()` |
| `applications` | `applications_select/insert/update/delete_own` | All ops where `student_id = auth.uid()` |
| `payments` | `payments_select_own` | SELECT where `student_id = auth.uid()` |
| `payments` | `payments_insert_own` | INSERT where `student_id = auth.uid()` |
| `payments` | — (no UPDATE policy) | Status changes **server-only** (service-role, JazzCash callback after server-side verification). A student can never mark their own payment `verified`. |
| `payment_events` | `payment_events_select_own` | SELECT where parent payment belongs to `auth.uid()` |
| `payment_events` | — (no INSERT policy) | INSERT **server-only** |
| `user_authorizations` | `authorizations_select_own` | SELECT where `student_id = auth.uid()` (a blocked student can see their own status) |
| `user_authorizations` | — (no INSERT/UPDATE/DELETE policy) | Blocking / review / unblocking **server-only** |
| `storage.objects` | `storage_documents_select/insert/update/delete_own` | Each op only when `bucket_id = 'student-documents'` and first path segment = `auth.uid()` |

**Super Admin access is server-side only** — service-role client + a server
check that the session user's email is `zaynfaisalzf@gmail.com`. There is
no client RLS bypass and no policy keyed on the owner email.

## Storage

Bucket **`student-documents`**, `public = false`. Object paths
`<uid>/<document-id>/<filename>`. Downloads via **signed URLs generated
server-side with short expiry only** — never public URLs. The server route
that signs a URL must still verify the requester owns the
`student_documents` row first.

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
-- 1. All six tables exist
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in ('student_profiles','student_documents','applications',
                     'payments','payment_events','user_authorizations')
order by table_name;

-- 2. RLS is ON on every student-owned table (all six must return true)
select schemaname, tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('student_profiles','student_documents','applications',
                    'payments','payment_events','user_authorizations')
order by tablename;

-- 3. Policies present (expect 2 on profiles, 4 on documents, 4 on
--    applications, 2 on payments, 1 on payment_events, 1 on
--    user_authorizations = 14 table policies)
select schemaname, tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- 4. Storage bucket is private and its policies exist
select id, name, public from storage.buckets where id = 'student-documents';
select policyname, cmd from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname like 'storage_documents_%' order by policyname;

-- 5. Tables start empty (all must return 0 before the §6 import in
--    MIGRATION.md; after import, student_profiles = 1,
--    user_authorizations = 1, everything else = 0)
select 'student_profiles' as t, count(*) from student_profiles union all
select 'student_documents', count(*) from student_documents union all
select 'applications', count(*) from applications union all
select 'payments', count(*) from payments union all
select 'payment_events', count(*) from payment_events union all
select 'user_authorizations', count(*) from user_authorizations;

-- 6. Uniqueness guards exist (partial unique indexes on identity numbers)
select indexname from pg_indexes
where schemaname = 'public'
  and indexname in ('student_profiles_passport_number_uidx',
                    'student_profiles_cnic_number_uidx',
                    'user_authorizations_student_id_uidx');
```

Expected: 6 tables, `rowsecurity = true` on all 6, 14 table policies + 4
storage policies, bucket `public = false`, all counts 0 before import.

## Blocked / not done here

- **Migrations are NOT applied.** No Supabase access token, anon key, or
  service-role key was available to this task, and none was invented.
  A human must run `supabase link` + `supabase db push` (or the SQL
  Editor) with real credentials.
- **No data import performed** — see `MIGRATION.md` §6 for the steps; the
  single live student must be created in Supabase Auth first.
- **Open decision (MIGRATION.md §3):** the live profile has 18 extra fields
  (`dob`, `nationality`, `identity_key`, …) with no column in spec §3 —
  extend the profile table or add an extension table before importing.
- **Google Login is NOT marked active** and JazzCash stays **sandbox-only**;
  both need real-browser verification in a later step.
