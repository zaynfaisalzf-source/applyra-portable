# Applyra — Data Migration Note (artifact SQLite → Supabase Postgres)

**Status: authored only — nothing here has been applied to the live Supabase
project.** The migrations in `supabase/migrations/` (`0001`–`0004`, fixed
4 Dec 2026) define one canonical 10-table schema matching the Express
server exactly (`students`, `profiles`, `documents`, `applications`,
`payments`, `payment_events`, `user_authorizations`, `duplicate_cases`,
`notifications`, `support_tickets`). The earlier rebuild-spec tables
(`student_profiles` / `student_documents`) are NOT created anywhere and
must not be imported into — the server never reads them. If both the old
spec files and this set were ever applied to the same project they would
conflict; apply **only** the `0001`–`0004` files in this folder.

## 1. What the live SQLite database actually contains

Verified by direct inspection of the artifact database
(`ts-spaces/applyra-2/app.db`) on 4 Dec 2026. It has **8 tables**:

| SQLite table | Rows | Fate in the new schema |
|---|---|---|
| `students` | 1 | → `students` row (§2) |
| `profiles` | 1 | → `profiles` row, same student (§2, §3) |
| `documents` | 0 | → `documents` (nothing to move) |
| `applications` | 0 | → `applications` (nothing to move) |
| `payments` | 0 | → `payments` (nothing to move) |
| `duplicate_cases` | 0 | → `duplicate_cases` (nothing to move) |
| `notifications` | 1 | → `notifications` row (§5) |
| `support_tickets` | 0 | → `support_tickets` (nothing to move) |

**`payment_events` and `user_authorizations` are NEW tables.** They do not
exist in SQLite and have no rows to migrate — they start empty and are
populated only by real runtime events afterwards.

Net effect: the only real data to carry over is **1 student + 1 profile +
1 notification**. Everything else starts empty, and the production tables
start with **no fake records, no demo payments, no seeded profiles**.

## 2. Integer ids → uuids

SQLite uses `INTEGER PRIMARY KEY AUTOINCREMENT`; Postgres uses uuids.

- **Students:** the old integer `students.id` is discarded as a key.
  Generate a fresh uuid (`gen_random_uuid()`) for the `students` row and
  keep a one-off mapping table during the import (old integer id → new
  uuid); delete it afterwards. `auth_user_id` stays NULL unless the
  student later links a Supabase Auth / Google identity.
- **All other tables:** generate fresh uuids on import; resolve
  `student_id` through the mapping table above.
- **Timestamps:** SQLite stores epoch integers (`created_at INTEGER`).
  Convert with `to_timestamp(epoch)` on import.
- **Passwords are NOT migrated.** `students.password_hash` / `salt` must
  never leave the artifact. The student sets a new password through the
  app's reset flow after cutover. Document this to the student before
  cutover.

## 3. Field-level mapping (student + profile)

`students` → `students` (same names, except the id):

| SQLite `students` | New `students` | Notes |
|---|---|---|
| `id` (int) | `id` (uuid) | fresh uuid (§2); `auth_user_id` NULL for now |
| `email` | `email` | unique |
| `full_name` | `full_name` | |
| `password_hash`, `salt` | — | **not migrated** (§2) |
| `role`, `status` | `role`, `status` | same values (`student`/`admin`, `active`/`blocked`) |
| `free_credit_used` (0/1) | `free_credit_used` | same |
| `session_token` | — | sessions are re-issued on next login; do not carry tokens over |
| `email_verified` | `email_verified` | same (0/1) |
| `verify_code`, `reset_code` | — | do not carry codes over |

`profiles` → `profiles` (same names — the 18 fields all have columns
here, so the old "18 extra fields" open decision is resolved):

| SQLite `profiles` | New `profiles` | Notes |
|---|---|---|
| `student_id` | `student_id` | resolved through the §2 mapping table |
| `dob`, `nationality`, `country_residence`, `phone`, `cnic`, `passport`, `address`, `current_university`, `degree`, `major`, `semester`, `cgpa`, `graduation_year`, `achievements`, `language_test`, `language_score`, `income_range`, `sponsor`, `identity_key` | same column names | copy as-is (all text) |

## 4. The empty tables and the two new tables

- **`documents` (0 rows):** file bytes in the artifact are keyed by
  `blob_key`; the new schema stores a `storage_path` in the private
  `student-documents` bucket. With 0 rows there is nothing to re-upload —
  but if files are added before cutover, re-upload each file to
  `<student-id>/<document-id>/<filename>` and insert the row with
  `status = 'Verified'`.
- **`applications` (0 rows):** value mapping for any future rows —
  SQLite `stage` defaults to `0`, the new CHECK allows 0–7, so `0` maps
  as-is; status values are already capitalised (`'Draft'`,
  `'Payment required'`, …) and map as-is; `uses_free_credit` (0/1) →
  `uses_free_credit` (boolean); `opportunity_id`, `opportunity_name`,
  `country`, `authorized_at` all have columns.
- **`payments` (0 rows):** `txn_ref` → `txn_ref` (unique); `amount`
  (TEXT) → `amount` numeric; status values are already capitalised
  (`'Payment required'`, …) and map as-is; `gateway_status`,
  `gateway_fee_pkr`, `net_settlement_pkr`, `settlement_status`,
  `amount_pkr` all have columns.
- **`duplicate_cases` (0 rows):** same shape; no rows to convert.
- **`payment_events` / `user_authorizations` (new):** start empty; the
  first rows come from real runtime events. Insert a `user_authorizations`
  row with `status = 'active'` for the imported student at cutover, so
  the blocked-check has a row to read.

## 5. What is deliberately NOT migrated

- **Session tokens and verification/reset codes** — re-issued after
  cutover; never carried over.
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
3. **Import** with a script (service-role client): insert `students` with
   a fresh uuid (record the old-id → new-uuid mapping), then `profiles`
   and `notifications` through the mapping; insert `user_authorizations`
   with `status = 'active'` for the student.
4. **Verify counts** before cutover (queries in `README.md`):
   `students` = 1, `profiles` = 1, `notifications` = 1,
   `user_authorizations` = 1, all other tables = 0, bucket
   `student-documents` empty.
5. **Confirm with the student** that their dashboard shows their own name
   and their profile data, then decommission `app.db` (keep the backup
   file, do not delete it).

## 7. Production start state

After the migrations and the §6 import, production is: **1 real student,
1 profile, 1 notification, 1 active authorization, 0 applications,
0 documents, 0 payments, 0 payment events, empty private bucket**. No fake
records, no demo payments, no seeded admin data — the Super Admin account
is Bilal's own (`zaynfaisalzf@gmail.com`), created by him signing in,
never seeded.
