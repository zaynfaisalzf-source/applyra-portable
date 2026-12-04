-- ============================================================================
-- Applyra — Migration 0002: applications + payments + payment_events
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
-- No secrets, no fake/seed data.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- applications — one row per application a student starts.
-- stage 1–10 = position in the 10-stage workspace.
-- is_free_application = true only for the FIRST application of a verified
-- identity. A duplicate/blocked identity gets no free credit (spec §3.4).
-- ---------------------------------------------------------------------------
create table if not exists public.applications (
  id                  uuid primary key default gen_random_uuid(),
  student_id          uuid not null references public.student_profiles (id) on delete cascade,
  opportunity         text not null,
  stage               int not null default 1 check (stage between 1 and 10),
  status              text not null default 'draft'
                      check (status in ('draft', 'in_progress', 'submitted', 'blocked')),
  is_free_application boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists applications_student_id_idx
  on public.applications (student_id);

create index if not exists applications_status_idx
  on public.applications (student_id, status);

drop trigger if exists applications_set_updated_at on public.applications;
create trigger applications_set_updated_at
  before update on public.applications
  for each row execute function public.set_updated_at();

alter table public.applications enable row level security;

-- ---------------------------------------------------------------------------
-- payments — one row per payment attempt.
-- jazzcash_txn_ref is the Applyra-generated reference, unique per attempt.
-- status may only move to 'verified' via the server-side JazzCash callback
-- after server-side verification — never from the client (see RLS, 0003).
-- Amounts: $9.99 USD or Rs 2,800 PKR per paid application (first is free).
-- ---------------------------------------------------------------------------
create table if not exists public.payments (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references public.student_profiles (id) on delete cascade,
  application_id   uuid references public.applications (id) on delete set null,
  amount           numeric(10, 2) not null check (amount >= 0),
  currency         text not null check (currency in ('USD', 'PKR')),
  method           text check (method in ('jazzcash_card', 'jazzcash_wallet')),
  jazzcash_txn_ref text unique,
  status           text not null default 'pending'
                   check (status in ('pending', 'verified', 'failed', 'refunded')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists payments_student_id_idx
  on public.payments (student_id);

create index if not exists payments_application_id_idx
  on public.payments (application_id);

-- jazzcash_txn_ref already has a unique index via the unique constraint;
-- this index exists only to make the lookup explicit in verification queries.
create index if not exists payments_txn_ref_idx
  on public.payments (jazzcash_txn_ref);

drop trigger if exists payments_set_updated_at on public.payments;
create trigger payments_set_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

alter table public.payments enable row level security;

-- ---------------------------------------------------------------------------
-- payment_events — append-only audit log for every payment state change.
-- payload holds the raw gateway response; server-side only, never written
-- or read directly by the client.
-- ---------------------------------------------------------------------------
create table if not exists public.payment_events (
  id         uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  event_type text not null
             check (event_type in ('initiated', 'callback_received', 'verified', 'failed')),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists payment_events_payment_id_idx
  on public.payment_events (payment_id);

create index if not exists payment_events_created_idx
  on public.payment_events (payment_id, created_at);

alter table public.payment_events enable row level security;
