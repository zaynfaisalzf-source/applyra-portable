-- 0005 — Applyra Express-backend tables (task data model).
--
-- The rebuild spec §3 authored student_profiles / student_documents /
-- applications / payments / payment_events / user_authorizations with
-- different names and shapes. This migration creates the tables the
-- Express backend actually uses (students, profiles, documents,
-- applications, payments, payment_events, user_authorizations,
-- duplicate_cases, notifications, support_tickets) WITHOUT dropping
-- the spec tables, so nothing already authored is lost. If the spec
-- tables are ever adopted instead, the store layer's table names are
-- the single place to change.
--
-- Apply in the Supabase SQL editor or via `supabase db push`.
-- RLS: enabled on every table; students read/write their own rows
-- (auth.uid() = students.id, which references auth.users(id));
-- service-role (server) bypasses RLS for admin + duplicate checks.
-- Storage bucket `student-documents` must be PRIVATE; see 0004.

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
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

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  opportunity_id text not null,
  opportunity_name text not null,
  country text not null,
  status text not null default 'Draft',
  stage integer not null default 0 check (stage >= 0 and stage <= 7),
  uses_free_credit boolean not null default false,
  authorized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists applications_student_idx on public.applications (student_id, created_at desc);
create index if not exists applications_opportunity_idx on public.applications (student_id, opportunity_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  application_id uuid not null unique references public.applications(id) on delete cascade,
  amount numeric not null default 9.99,
  currency text not null default 'USD',
  status text not null default 'Payment required',
  provider text not null default 'manual' check (provider in ('manual', 'jazzcash')),
  txn_ref text unique,
  amount_pkr integer,
  gateway_status text not null default 'Not started',
  gateway_fee_pkr integer,
  net_settlement_pkr integer,
  settlement_status text not null default 'Not started',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payments_student_idx on public.payments (student_id, created_at desc);

create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete cascade,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists payment_events_payment_idx on public.payment_events (payment_id, created_at);

create table if not exists public.user_authorizations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null,
  reason text not null,
  duplicate_of_student_id uuid references public.students(id) on delete set null,
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists user_authorizations_student_idx on public.user_authorizations (student_id, created_at desc);

create table if not exists public.duplicate_cases (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  duplicate_of_student_id uuid references public.students(id) on delete set null,
  identity_key text,
  reason text not null,
  status text not null default 'Open',
  created_at timestamptz not null default now()
);
create index if not exists duplicate_cases_student_idx on public.duplicate_cases (student_id, created_at desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists notifications_student_idx on public.notifications (student_id, created_at desc);

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  subject text not null,
  message text not null,
  status text not null default 'Open',
  created_at timestamptz not null default now()
);
create index if not exists support_tickets_student_idx on public.support_tickets (student_id, created_at desc);

-- RLS on every table. Students can read their own rows; writes to
-- payments / authorizations / cases are server-only (service role).
alter table public.students enable row level security;
alter table public.profiles enable row level security;
alter table public.documents enable row level security;
alter table public.applications enable row level security;
alter table public.payments enable row level security;
alter table public.payment_events enable row level security;
alter table public.user_authorizations enable row level security;
alter table public.duplicate_cases enable row level security;
alter table public.notifications enable row level security;
alter table public.support_tickets enable row level security;

-- Own-rows-only read policies (server uses service role; these guard
-- any anon/authenticated client access and direct queries).
drop policy if exists "own student row" on public.students;
create policy "own student row" on public.students
  for select using (auth.uid() = id);

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = student_id);

drop policy if exists "own documents" on public.documents;
create policy "own documents" on public.documents
  for all using (auth.uid() = student_id);

drop policy if exists "own applications" on public.applications;
create policy "own applications" on public.applications
  for all using (auth.uid() = student_id);

drop policy if exists "own payments read" on public.payments;
create policy "own payments read" on public.payments
  for select using (auth.uid() = student_id);

drop policy if exists "own payment events read" on public.payment_events;
create policy "own payment events read" on public.payment_events
  for select using (
    exists (select 1 from public.payments p where p.id = payment_id and p.student_id = auth.uid())
  );

drop policy if exists "own authorizations read" on public.user_authorizations;
create policy "own authorizations read" on public.user_authorizations
  for select using (auth.uid() = student_id);

drop policy if exists "own notifications read" on public.notifications;
create policy "own notifications read" on public.notifications
  for select using (auth.uid() = student_id);

drop policy if exists "own tickets" on public.support_tickets;
create policy "own tickets" on public.support_tickets
  for all using (auth.uid() = student_id);
