# Applyra — Data Migration Note (artifact SQLite → Supabase Postgres)

**Status: authored only — nothing here has been applied to the live Supabase
project.** The six-table migrations in `supabase/migrations/` are new files,
written fresh from the rebuild spec (`~/workspace/applyra/rebuild-spec.md`
§3) and the live Drizzle/SQLite schema. They do **not** copy the older
`20261204000001_core_schema.sql` / `20261204000002_private_storage.sql`
files that exist in the local `applyra-2` space copy — different filenames,
different column names (`id` vs `student_id` as the profile PK), and a
different table set (the older files predate `payment_events` and
`user_authorizations`). If both sets were ever applied to the same project
they would conflict; apply **only** the `0001`–`0004` files in this folder.

## 1. What the live SQLite database actually contains

Verified by direct inspection of the artifact database
(`ts-spaces/applyra-2/app.db`) on 4 Dec 2026. It has **8 tables**:

| SQLite table | Rows | Fate in the new schema |
|---|---|---|
| `students` | 1 | → Supabase Auth user + `student_profiles` row (§2) |
| `profiles` | 1 | → merged into `student_profiles` (§2, §3) |
| `documents` | 0 | → `student_documents` (nothing to move) |
| `applications` | 0 | → `applications` (nothing to move) |
| `payments` | 0 | → `payments` (nothing to move) |
| `duplicate_cases` | 0 | → concept replaced by `user_authorizations` (§4) |
| `notifications` | 1 | **No counterpart** in the six-table spec — not migrated (§5) |
| `support_tickets` | 0 | **No counterpart** in the six-table spec — not migrated (§5) |

**`payment_events` and `user_authorizations` are NEW tables required by the
rebuild spec (§3). They do not exist in SQLite and have no rows to migrate —
they start empty and are populated only by real runtime events afterwards.**

Net effect: the only real data to carry over is **1 student + 1 profile +
1 notification**. Everything else starts empty, and the production tables
start with **no fake records, no demo payments, no seeded profiles**.

## 2. Integer ids → uuids

SQLite uses `INTEGER PRIMARY KEY AUTOINCREMENT`; Postgres uses uuids.

- **Students:** the old integer `students.id` is discarded as a key. The
  student must exist in **Supabase Auth** first (sign up / sign in, or be
  created by an admin via the Auth API). The new `student_profiles.id` **is
  the Supabase Auth user id** (`auth.users.id`), a uuid. Keep a one-off
  mapping table during the import (old integer id → new auth uuid) and
  delete it afterwards; never store the old integer as a production key.
- **All other tables:** generate fresh uuids (`gen_random_uuid()`) on
  import; resolve `student_id` through the mapping table above.
- **Timestamps:** SQLite stores epoch integers (`created_at INTEGER`).
  Convert with `to_timestamp(epoch)` on import.
- **Passwords are NOT migrated.** `students.password_hash` / `salt` must
  never leave the artifact. The student sets a new password through
  Supabase Auth (or signs in with Google); the old hash is destroyed with
  the artifact database. Document this to the student before cutover.

## 3. Field-level mapping (student + profile)

`students` → `student_profiles`:

| SQLite `students` | New `student_profiles` | Notes |
|---|---|---|
| `id` (int) | `id` (uuid) | = new Supabase Auth user id (§2) |
| `email` | `email` | unique, must match the Auth email |
| `full_name` | `full_name` | |
| `password_hash`, `salt` | — | **not migrated** (§2) |
| `role`, `status` | — | role/status live in Auth + `user_authorizations` now |
| `free_credit_used` (0/1) | `applications.is_free_application` | per-application flag, not a student flag; a used free credit means the student's first application (if any) was free — with 0 applications on record, the free credit is still available, subject to identity verification |
| `session_token` | — | sessions are Supabase Auth JWTs now |
| `email_verified` | — | Supabase Auth `email_confirmed_at` is the source of truth |
| `verify_code`, `reset_code` | — | Auth email flows replace these; do not carry codes over |

`profiles` → `student_profiles` (§3 profile is deliberately slim):

| SQLite `profiles` | New location | Notes |
|---|---|---|
| `student_id` | `student_profiles.id` | same row, same owner |
| `phone`, `cnic`, `passport` | `phone`, `cnic_number`, `passport_number` | renamed; unique-when-present indexes enforce duplicate detection |
| `dob`, `nationality`, `country_residence`, `address`, `current_university`, `degree`, `major`, `semester`, `cgpa`, `graduation_year`, `achievements`, `language_test`, `language_score`, `income_range`, `sponsor`, `identity_key` | **no column in spec §3** | **Open decision, not silently dropped.** These 18 fields exist in the live profile but the rebuild spec's `student_profiles` does not define them. Before importing the 1 profile, decide: (a) extend `student_profiles` with these columns in a follow-up migration, or (b) move them to a `student_profile_details` extension table. Do **not** discard them without Bilal's call — the single existing profile is real student data. |

## 4. The empty tables and the two new tables

- **`documents` (0 rows):** file bytes in the artifact are keyed by
  `blob_key`; the new schema stores a `storage_path` in the private
  `student-documents` bucket. With 0 rows there is nothing to re-upload —
  but if files are added before cutover, re-upload each file to
  `<auth-uid>/<document-id>/<filename>` and insert the row with
  `upload_status = 'ready'`.
- **`applications` (0 rows):** value mapping for any future rows —
  SQLite `stage` defaults to `0`, the new CHECK requires 1–10, so map
  `0 → 1`; status `'Draft'` → `'draft'` (lowercase enum); `uses_free_credit`
  (0/1) → `is_free_application` (boolean); `opportunity_name` →
  `opportunity`; `opportunity_id`/`country`/`authorized_at` have no
  counterpart in §3 and would need a follow-up migration if required.
- **`payments` (0 rows):** `txn_ref` → `jazzcash_txn_ref` (unique);
  `amount` (TEXT) → `amount numeric(10,2)`; status values are free text in
  SQLite (`'Payment required'`) and must map to
  `pending` / `verified` / `failed` / `refunded`; the `gateway_*` and
  `amount_pkr` / `net_settlement_pkr` fields have no column in §3 — gateway
  detail belongs in `payment_events.payload` (jsonb) going forward.
- **`duplicate_cases` (0 rows) → `user_authorizations` (new):** the concept
  carries over but the shape changes — `blocked_student_id` →
  `student_id`, `existing_student_id` → `duplicate_of_student_id`,
  `match_type`/`reason` → `reason` (`duplicate_passport` /
  `duplicate_cnic`), `status` → `blocked_duplicate` / `pending_review` /
  `active`. No rows to convert.
- **`payment_events` (new, no SQLite equivalent):** append-only audit log.
  Starts empty; the first rows come from real sandbox payment tests.

## 5. What is deliberately NOT migrated

- **The 1 `notifications` row:** the six-table spec has no notifications
  table. Record its title/body separately (outside this migration) if
  Bilal wants the message preserved; otherwise it is dropped at cutover
  with his acknowledgement. Do not invent a notifications table to hold it.
- **`support_tickets` (0 rows):** no counterpart table; support history
  starts empty. If ticket support is needed later, it is a new feature
  with its own migration.
- **Anything marked "test"/"demo":** the live database holds one real
  student; no demo rows exist and none are created.

## 6. How to export / import without losing data

Run only after the `0001`–`0004` migrations are applied and verified
(see `README.md`). Use the **service-role key** (server-side only) for the
import — RLS blocks client inserts of another user's rows by design.

1. **Freeze the artifact app** (stop writes) and back up `app.db`:
   `sqlite3 app.db ".backup app-backup-YYYYMMDD.db"`.
2. **Export** the three non-empty tables to CSV/JSON:
   `sqlite3 -header -csv app.db "select * from students;" > students.csv`
   (same for `profiles`, `notifications`).
3. **Create the Auth user** for the student in Supabase (signup or Admin
   API) and record the returned uuid. The student then resets/sets their
   password — see §2.
4. **Import the profile** with a script (service-role client):
   insert `student_profiles` with `id = <auth uuid>`, mapped fields per
   §3; insert the row into `user_authorizations` with `status = 'active'`
   for the same student (so the blocked-check has a row to read).
5. **Verify counts** before cutover (queries in `README.md`):
   `student_profiles` = 1, `user_authorizations` = 1, all other tables = 0,
   bucket `student-documents` empty.
6. **Confirm with the student** that their dashboard shows their own name
   and their profile data, then decommission `app.db` (keep the backup
   file, do not delete it).

## 7. Production start state

After the migrations and the §6 import, production is: **1 real student,
1 profile, 1 active authorization, 0 applications, 0 documents, 0
payments, 0 payment events, empty private bucket**. No fake records, no
demo payments, no seeded admin data — the Super Admin account is Bilal's
own (`zaynfaisalzf@gmail.com`), created by him signing in, never seeded.
