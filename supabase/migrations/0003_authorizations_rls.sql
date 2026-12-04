-- ============================================================================
-- Applyra — Migration 0003: user_authorizations + ALL RLS policies
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
--
-- RLS model (rebuild-spec §3.2):
--   * Every student-owned table: own rows only, scoped by auth.uid().
--   * Server-only writes (payments UPDATE, payment_events INSERT,
--     user_authorizations INSERT/UPDATE) have NO policy for the
--     `authenticated` role — they can only happen through the service-role
--     client in server code. There is deliberately NO client-side policy
--     that lets a student mark their own payment verified or unblock
--     themselves.
--   * Super Admin access is server-side only: service-role client + a
--     server check that the session user's email = zaynfaisalzf@gmail.com.
--     NEVER a client RLS bypass / policy keyed on the owner email.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- user_authorizations — account status / blocking + Super Admin review flags.
-- One row per student (unique student_id). A 2nd account sharing a passport
-- or CNIC gets status = 'blocked_duplicate', reason = duplicate_passport /
-- duplicate_cnic, duplicate_of_student_id = the earlier account. Blocked
-- accounts get no free credit and cannot create applications, upload, or
-- pay; unblocking is a Super Admin action only (server-side).
-- ---------------------------------------------------------------------------
create table if not exists public.user_authorizations (
  id                     uuid primary key default gen_random_uuid(),
  student_id             uuid not null references public.student_profiles (id) on delete cascade,
  status                 text not null default 'active'
                         check (status in ('active', 'blocked_duplicate', 'pending_review')),
  reason                 text,
  duplicate_of_student_id uuid references public.student_profiles (id) on delete set null,
  reviewed_by            text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create unique index if not exists user_authorizations_student_id_uidx
  on public.user_authorizations (student_id);

create index if not exists user_authorizations_status_idx
  on public.user_authorizations (status);

drop trigger if exists user_authorizations_set_updated_at on public.user_authorizations;
create trigger user_authorizations_set_updated_at
  before update on public.user_authorizations
  for each row execute function public.set_updated_at();

alter table public.user_authorizations enable row level security;

-- ============================================================================
-- RLS POLICIES
-- All policies are for the `authenticated` role only. `anon` gets nothing:
-- with RLS enabled and no policy for anon, unauthenticated access is denied.
-- The service-role key bypasses RLS by design — it must live server-side
-- only and is how all admin/server writes happen.
-- ============================================================================

-- --- student_profiles: SELECT / UPDATE own row only (id = auth.uid()).
-- No INSERT policy for authenticated: rows are created server-side
-- (auth.users trigger in 0001, or the auth callback Route Handler).
drop policy if exists "profiles_select_own" on public.student_profiles;
create policy "profiles_select_own"
  on public.student_profiles for select to authenticated
  using (id = auth.uid());

drop policy if exists "profiles_update_own" on public.student_profiles;
create policy "profiles_update_own"
  on public.student_profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- --- student_documents: all operations, own rows only.
drop policy if exists "documents_select_own" on public.student_documents;
create policy "documents_select_own"
  on public.student_documents for select to authenticated
  using (student_id = auth.uid());

drop policy if exists "documents_insert_own" on public.student_documents;
create policy "documents_insert_own"
  on public.student_documents for insert to authenticated
  with check (student_id = auth.uid());

drop policy if exists "documents_update_own" on public.student_documents;
create policy "documents_update_own"
  on public.student_documents for update to authenticated
  using (student_id = auth.uid())
  with check (student_id = auth.uid());

drop policy if exists "documents_delete_own" on public.student_documents;
create policy "documents_delete_own"
  on public.student_documents for delete to authenticated
  using (student_id = auth.uid());

-- --- applications: all operations, own rows only.
drop policy if exists "applications_select_own" on public.applications;
create policy "applications_select_own"
  on public.applications for select to authenticated
  using (student_id = auth.uid());

drop policy if exists "applications_insert_own" on public.applications;
create policy "applications_insert_own"
  on public.applications for insert to authenticated
  with check (student_id = auth.uid());

drop policy if exists "applications_update_own" on public.applications;
create policy "applications_update_own"
  on public.applications for update to authenticated
  using (student_id = auth.uid())
  with check (student_id = auth.uid());

drop policy if exists "applications_delete_own" on public.applications;
create policy "applications_delete_own"
  on public.applications for delete to authenticated
  using (student_id = auth.uid());

-- --- payments: SELECT / INSERT own only. NO UPDATE policy for
-- authenticated — a student must never mark their own payment verified.
-- Status changes happen server-side (service-role) in the JazzCash
-- callback after server-side verification.
drop policy if exists "payments_select_own" on public.payments;
create policy "payments_select_own"
  on public.payments for select to authenticated
  using (student_id = auth.uid());

drop policy if exists "payments_insert_own" on public.payments;
create policy "payments_insert_own"
  on public.payments for insert to authenticated
  with check (student_id = auth.uid());

-- --- payment_events: SELECT own only (via the parent payment).
-- NO INSERT policy for authenticated — events are written server-side only.
drop policy if exists "payment_events_select_own" on public.payment_events;
create policy "payment_events_select_own"
  on public.payment_events for select to authenticated
  using (
    exists (
      select 1 from public.payments p
      where p.id = payment_events.payment_id
        and p.student_id = auth.uid()
    )
  );

-- --- user_authorizations: SELECT own only, so a blocked student can see
-- their own status. NO INSERT / UPDATE / DELETE policy for authenticated —
-- blocking, review and unblocking are Super Admin actions, server-side only
-- (service-role client + email check zaynfaisalzf@gmail.com).
drop policy if exists "authorizations_select_own" on public.user_authorizations;
create policy "authorizations_select_own"
  on public.user_authorizations for select to authenticated
  using (student_id = auth.uid());
