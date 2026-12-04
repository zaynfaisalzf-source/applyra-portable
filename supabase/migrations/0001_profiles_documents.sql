-- ============================================================================
-- Applyra — Migration 0001: student_profiles + student_documents
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
-- No secrets, no fake/seed data. All ids are uuid; profile id = auth.users id.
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
-- student_profiles — one row per student account.
-- id is the Supabase Auth user id (auth.users.id), cascade on user delete.
-- ---------------------------------------------------------------------------
create table if not exists public.student_profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  email           text not null unique,
  full_name       text,
  passport_number text,
  cnic_number     text,
  phone           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- Unique identity numbers only when present (NULLs never collide).
-- These partial unique indexes are the duplicate-identity detection surface:
-- a 2nd account presenting an existing passport/CNIC must be BLOCKED, not
-- merely rejected (see rebuild-spec §3.4).
create unique index if not exists student_profiles_passport_number_uidx
  on public.student_profiles (passport_number)
  where passport_number is not null;

create unique index if not exists student_profiles_cnic_number_uidx
  on public.student_profiles (cnic_number)
  where cnic_number is not null;

create index if not exists student_profiles_email_idx
  on public.student_profiles (email);

drop trigger if exists student_profiles_set_updated_at on public.student_profiles;
create trigger student_profiles_set_updated_at
  before update on public.student_profiles
  for each row execute function public.set_updated_at();

-- RLS on from the start (policies are defined in 0003_authorizations_rls.sql).
alter table public.student_profiles enable row level security;

-- ---------------------------------------------------------------------------
-- Server-side profile creation on signup.
-- A profile row is created by the server (never by a direct client INSERT):
-- this trigger on auth.users covers email/Google signups. It is idempotent
-- (on conflict do nothing) so a Route Handler creating the same row cannot
-- double-insert. If the app instead creates profiles only in the auth
-- callback Route Handler, drop this trigger — never run both paths blindly.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.student_profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- student_documents — Document Vault rows. Files live in the private
-- `student-documents` storage bucket (see 0004_storage_buckets.sql);
-- storage_path is a bucket path, never a public URL.
-- ---------------------------------------------------------------------------
create table if not exists public.student_documents (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references public.student_profiles (id) on delete cascade,
  file_name        text not null,
  file_type        text,
  file_size_bytes  bigint,
  storage_path     text not null,
  document_category text,
  upload_status    text not null default 'uploading'
                   check (upload_status in ('uploading', 'ready', 'failed')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists student_documents_student_id_idx
  on public.student_documents (student_id);

create index if not exists student_documents_category_idx
  on public.student_documents (student_id, document_category);

drop trigger if exists student_documents_set_updated_at on public.student_documents;
create trigger student_documents_set_updated_at
  before update on public.student_documents
  for each row execute function public.set_updated_at();

alter table public.student_documents enable row level security;
