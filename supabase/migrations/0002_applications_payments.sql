-- ============================================================================
-- Applyra — Migration 0002: applications + payments + payment_events
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
-- No secrets, no fake/seed data.
--
-- FIX (4 Dec 2026): the previous version of this file created spec tables
-- with lowercase status CHECKs (draft/in_progress/..., pending/verified/...)
-- and stage 1-10, while the server writes capitalised statuses
-- (Draft, Payment required, Pending, Verified, ...) and stage 0-7
-- (see server/src/store/types.ts). Those CHECKs would have rejected every
-- server write. The shapes below match the server exactly, including the
-- JazzCash fields the server reads/writes (txn_ref, amount_pkr,
-- gateway_status, gateway_fee_pkr, net_settlement_pkr, settlement_status).
-- `payments.application_id` is NOT NULL UNIQUE in the server model: one
-- payment row per application, retry reuses the same row.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- applications — one row per application a student starts.
-- stage 0-7 = server cap (client displays 10 stages; 8-10 are the student
-- acting on the portal, see ENDPOINTS.md). status values are exactly the
-- ApplicationStatus union in server/src/store/types.ts.
-- uses_free_credit = true only for the FIRST application of a verified
-- identity. A duplicate/blocked identity gets no free credit.
-- ---------------------------------------------------------------------------
create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  opportunity_id text not null,
  opportunity_name text not null,
  country text not null,
  status text not null default 'Draft'
    check (status in ('Draft', 'Eligibility review', 'Payment required',
                      'Queued', 'Awaiting student action', 'Submitted',
                      'Cancelled')),
  stage integer not null default 0 check (stage >= 0 and stage <= 7),
  uses_free_credit boolean not null default false,
  authorized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists applications_student_idx on public.applications (student_id, created_at desc);
create index if not exists applications_opportunity_idx on public.applications (student_id, opportunity_id);
drop trigger if exists applications_set_updated_at on public.applications;
create trigger applications_set_updated_at
  before update on public.applications
  for each row execute function public.set_updated_at();
alter table public.applications enable row level security;

-- ---------------------------------------------------------------------------
-- payments — one row per payment attempt (one per application; retry
-- reuses the same row). txn_ref is the Applyra-generated reference
-- (APPLYRA-<id>-<random>), unique per attempt. status values are exactly
-- the PaymentStatus union in server/src/store/types.ts. Status may only
-- move to 'Verified' via the server-side JazzCash callback after
-- server-side verification — never from the client (see RLS, 0003).
-- Amounts: $9.99 USD or Rs 2,800 PKR per paid application (first is free).
-- ---------------------------------------------------------------------------
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  application_id uuid not null unique references public.applications(id) on delete cascade,
  amount numeric not null default 9.99,
  currency text not null default 'USD',
  status text not null default 'Payment required'
    check (status in ('Payment required', 'Pending', 'Verified', 'Failed',
                      'Cancelled', 'Refunded')),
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
create index if not exists payments_txn_ref_idx on public.payments (txn_ref);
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
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete cascade,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists payment_events_payment_idx on public.payment_events (payment_id, created_at);
alter table public.payment_events enable row level security;
