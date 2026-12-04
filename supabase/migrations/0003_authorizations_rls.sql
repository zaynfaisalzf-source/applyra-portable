-- ============================================================================
-- Applyra — Migration 0003: user_authorizations + duplicate_cases +
-- notifications + support_tickets + ALL RLS policies
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
--
-- FIX (4 Dec 2026): the previous version created a second, incompatible
-- `user_authorizations` table (student_profiles FK, lowercase status) that
-- collided with the backend table, and its RLS used auth.uid() against
-- student_profiles.id. The tables below are the backend tables, and every
-- policy is written against the linkage that actually exists:
--   students.auth_user_id = auth.uid()
-- Students are created by the server (custom session-token auth), so a
-- student row with no linked auth user simply matches no policy — direct
-- PostgREST access is denied by default. All reads/writes in the app go
-- through the server with the service-role key, which bypasses RLS by
-- design; the policies below are defence-in-depth for any direct client
-- access, and they are all restricted `to authenticated` (never PUBLIC).
-- Super Admin access is server-side only (service-role + email check
-- zaynfaisalzf@gmail.com). NEVER a client RLS bypass.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- user_authorizations — account status / blocking + Super Admin review.
-- One row per student. A 2nd account sharing a passport/CNIC gets
-- status = 'blocked_duplicate', reason = duplicate_passport /
-- duplicate_cnic, duplicate_of_student_id = the earlier account.
-- ---------------------------------------------------------------------------
create table if not exists public.user_authorizations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null default 'active'
    check (status in ('active', 'blocked_duplicate', 'pending_review')),
  reason text not null default '',
  duplicate_of_student_id uuid references public.students(id) on delete set null,
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists user_authorizations_student_idx on public.user_authorizations (student_id, created_at desc);
drop trigger if exists user_authorizations_set_updated_at on public.user_authorizations;
create trigger user_authorizations_set_updated_at
  before update on public.user_authorizations
  for each row execute function public.set_updated_at();
alter table public.user_authorizations enable row level security;

create table if not exists public.duplicate_cases (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  duplicate_of_student_id uuid references public.students(id) on delete set null,
  identity_key text,
  reason text not null,
  status text not null default 'Open' check (status in ('Open', 'Resolved')),
  created_at timestamptz not null default now()
);
create index if not exists duplicate_cases_student_idx on public.duplicate_cases (student_id, created_at desc);
alter table public.duplicate_cases enable row level security;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists notifications_student_idx on public.notifications (student_id, created_at desc);
alter table public.notifications enable row level security;

create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  subject text not null,
  message text not null,
  status text not null default 'Open',
  created_at timestamptz not null default now()
);
create index if not exists support_tickets_student_idx on public.support_tickets (student_id, created_at desc);
alter table public.support_tickets enable row level security;

-- ============================================================================
-- RLS POLICIES — all `to authenticated` only; `anon` gets nothing.
-- Ownership is checked through students.auth_user_id = auth.uid().
-- Writes to payments / payment_events / user_authorizations /
-- duplicate_cases are server-only: no INSERT/UPDATE policy for
-- `authenticated` on those tables, so a student can never mark their own
-- payment verified or unblock themselves.
-- ============================================================================

-- Helper predicate, inlined per policy (Postgres has no policy functions
-- without a helper; the EXISTS subquery is the check):
--   exists (select 1 from public.students s
--            where s.id = <row>.student_id and s.auth_user_id = auth.uid())

-- --- students: a linked Auth user reads their own row only.
drop policy if exists "own student row" on public.students;
create policy "own student row" on public.students
  for select to authenticated using (auth_user_id = auth.uid());

-- --- profiles: all ops, own row only (student_id links to students).
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()))
  with check (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));

-- --- documents: all ops, own rows only.
drop policy if exists "own documents" on public.documents;
create policy "own documents" on public.documents
  for all to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()))
  with check (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));

-- --- applications: all ops, own rows only.
drop policy if exists "own applications" on public.applications;
create policy "own applications" on public.applications
  for all to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()))
  with check (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));

-- --- payments: SELECT own only. NO UPDATE/DELETE policy for authenticated.
drop policy if exists "own payments read" on public.payments;
create policy "own payments read" on public.payments
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));

-- --- payment_events: SELECT own only (via the parent payment).
drop policy if exists "own payment events read" on public.payment_events;
create policy "own payment events read" on public.payment_events
  for select to authenticated
  using (exists (
    select 1 from public.payments p
    join public.students s on s.id = p.student_id
    where p.id = payment_id and s.auth_user_id = auth.uid()
  ));

-- --- user_authorizations: SELECT own only (a blocked student can see
-- their own status). NO INSERT/UPDATE/DELETE for authenticated.
drop policy if exists "own authorizations read" on public.user_authorizations;
create policy "own authorizations read" on public.user_authorizations
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));

-- --- duplicate_cases: SELECT own only. NO write policy for authenticated.
drop policy if exists "own duplicate cases read" on public.duplicate_cases;
create policy "own duplicate cases read" on public.duplicate_cases
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));

-- --- notifications: SELECT own only.
drop policy if exists "own notifications read" on public.notifications;
create policy "own notifications read" on public.notifications
  for select to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));

-- --- support_tickets: all ops, own rows only.
drop policy if exists "own tickets" on public.support_tickets;
create policy "own tickets" on public.support_tickets
  for all to authenticated
  using (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()))
  with check (exists (select 1 from public.students s where s.id = student_id and s.auth_user_id = auth.uid()));
