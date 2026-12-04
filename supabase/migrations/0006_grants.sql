-- ============================================================================
-- Applyra — Migration 0006: table privileges (GRANTS)
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
--
-- WHY THIS EXISTS (found 5 Dec 2026 01:45 PKT): migrations 0001-0004 were
-- applied through the SQL Editor as raw DDL, so the tables are owned by
-- `postgres` and NO role other than postgres has any privilege on them.
-- The app connects with the service_role key, and service_role BYPASSES
-- row-level security but does NOT bypass table-level privileges — every
-- query failed with `42501 permission denied for table students` and the
-- whole app returned HTTP 500 "internal_error" on any database access
-- (register, login, ...). RLS policies alone are not enough; the roles
-- need GRANTs first, then the policies restrict what each role may do.
--
-- WHAT IT GRANTS:
-- - service_role: ALL on every table/sequence in public (the server's
--   Supabase client; RLS is bypassed for service_role by design).
-- - authenticated: SELECT/INSERT/UPDATE/DELETE on every table in public
--   (the RLS policies in 0001-0003 restrict authenticated users to their
--   own rows via auth.uid(); without these grants the policies can never
--   permit a row).
-- - anon: nothing (no policy covers anon; anonymous access stays denied).
-- - ALTER DEFAULT PRIVILEGES: tables created later by postgres (future
--   migrations run in the SQL Editor) automatically get the same grants,
--   so this class of failure cannot recur silently.
-- No secrets, no fake/seed data. Safe to re-run (GRANT is idempotent).
-- ============================================================================

-- Schema usage (normally already granted by Supabase defaults; harmless).
grant usage on schema public to service_role, authenticated;

-- Existing tables + sequences.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Future tables created by postgres (e.g. later migrations via SQL Editor).
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
