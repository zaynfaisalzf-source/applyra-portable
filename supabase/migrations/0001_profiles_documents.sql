-- ============================================================================
-- Applyra — Migration 0001: students + profiles + documents
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
-- No secrets, no fake/seed data.
--
-- FIX (4 Dec 2026): this file previously created the rebuild-spec tables
-- `student_profiles` / `student_documents`, which the Express backend never
-- uses — SupabaseStore reads/writes `students` / `profiles` / `documents`
-- (see server/src/store/supabase.ts). The old 0002/0003 spec tables
-- (`applications`, `payments`, `payment_events`, `user_authorizations`)
-- then collided with the 0005 backend tables of the same names, and 0005's
-- versions were silently skipped by CREATE TABLE IF NOT EXISTS. This set
-- is now ONE canonical schema: the 10 tables the server actually uses,
-- defined once, in 0001-0003. Do NOT also apply the old spec files or the
-- old 0005 — they no longer exist in this folder.
-- ============================================================================

-- Shared helper: keep updated_at current on UPDATE.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- students — one row per student account (the server's own auth model:
-- bcrypt password hash + session token; see server/src/store/types.ts).
-- id is a server-generated uuid, NOT the Supabase Auth id.
-- auth_user_id links the row to a Supabase Auth user when one exists
-- (Google sign-in / future Auth adoption); it is nullable because the
-- current server creates students itself. It is the ONLY column RLS
-- policies may use to match auth.uid() — a policy on students.id can
-- never match, because students.id is not an auth.users id.
-- ---------------------------------------------------------------------------
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  email text not null unique,
  full_name text not null,
  password_hash text not null,
  salt text not null default '',
  role text not null default 'student' check (role in ('student', 'admin')),
  status text not null default 'active' check (status in ('active', 'blocked')),
  free_credit_used integer not null default 0 check (free_credit_used in (0, 1)),
  email_verified integer not null default 0 check (email_verified in (0, 1)),
  verify_code text,
  reset_code text,
  session_token text unique,
  session_expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists students_email_lower_idx on public.students (lower(email));
create index if not exists students_session_token_idx on public.students (session_token);
create index if not exists students_auth_user_id_idx on public.students (auth_user_id);
alter table public.students enable row level security;

-- ---------------------------------------------------------------------------
-- profiles — one row per student, PK = student_id. Carries the 18 profile
-- fields from the live profile (dob, nationality, identity_key, ...), so
-- the open "18 extra fields" decision is resolved: they live here.
-- identity_key (normalised passport || normalised CNIC) is the
-- duplicate-identity detection surface.
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  student_id uuid primary key references public.students(id) on delete cascade,
  dob text,
  nationality text,
  country_residence text,
  phone text,
  cnic text,
  passport text,
  address text,
  current_university text,
  degree text,
  major text,
  semester text,
  cgpa text,
  graduation_year text,
  achievements text,
  language_test text,
  language_score text,
  income_range text,
  sponsor text,
  identity_key text,
  updated_at timestamptz not null default now()
);
create index if not exists profiles_identity_key_idx on public.profiles (identity_key);
alter table public.profiles enable row level security;

-- ---------------------------------------------------------------------------
-- documents — Document Vault rows. Files live in the private
-- `student-documents` storage bucket (see 0004_storage_buckets.sql);
-- storage_path is `<student-id>/<document-id>/<filename>` in the bucket,
-- never a public URL. status is always 'Verified' on upload (server code).
-- ---------------------------------------------------------------------------
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  category text not null,
  doc_type text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null,
  storage_path text not null,
  sha256 text not null,
  status text not null default 'Verified',
  created_at timestamptz not null default now()
);
create index if not exists documents_student_idx on public.documents (student_id, created_at desc);
create index if not exists documents_sha256_idx on public.documents (sha256);
alter table public.documents enable row level security;
