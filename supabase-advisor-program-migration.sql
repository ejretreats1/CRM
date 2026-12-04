-- ─────────────────────────────────────────────────────────────────────────────
-- Property Advisor Partner Program
-- Run in Supabase SQL Editor → New Query. Safe to re-run.
--
-- Advisors are independent contractors who bring vacation-rental owners to
-- E&J Retreats and stay the owner's point of contact. Each advisor gets a
-- token-protected portal (like the cleaner portal) with their own pipeline,
-- client list and monthly commission statements (5% of gross accommodation
-- revenue on properties attributed to them).
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists advisors (
  id text primary key,
  name text not null,
  email text not null,
  phone text,
  address text,
  market text,
  status text not null default 'invited',          -- invited | active | inactive
  commission_rate numeric not null default 5,      -- percent of gross accommodation revenue
  onboard_token uuid,                              -- invite link; cleared once the agreement is signed
  portal_token uuid,                               -- issued when the agreement is signed
  agreement jsonb,                                 -- signed Independent Advisor Agreement (see api/advisors.ts)
  agreement_signed_at timestamptz,
  notes text,
  invited_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists advisors_onboard_token_idx on advisors (onboard_token) where onboard_token is not null;
create unique index if not exists advisors_portal_token_idx on advisors (portal_token) where portal_token is not null;
create index if not exists advisors_email_idx on advisors (lower(email));

-- Leads an advisor registered (Section 7: lead registration establishes attribution).
alter table leads add column if not exists advisor_id text;
alter table leads add column if not exists onboarding_requested_at timestamptz;   -- advisor flagged the owner as ready to sign
create index if not exists leads_advisor_id_idx on leads (advisor_id) where advisor_id is not null;

-- Clients (owners) attributed to an advisor; every qualifying property of that
-- owner is commissionable while the attribution stands (Section 6.8).
alter table owners add column if not exists advisor_id text;
alter table owners add column if not exists advisor_attributed_at timestamptz;
create index if not exists owners_advisor_id_idx on owners (advisor_id) where advisor_id is not null;

-- A property the admin excludes from commission (e.g. a long-term lease, Section 6.3).
alter table properties add column if not exists advisor_excluded boolean not null default false;

-- Advisor activity (calls, meetings, walkthroughs) lives in the shared outreach log.
alter table outreach_entries add column if not exists advisor_id text;
create index if not exists outreach_entries_advisor_id_idx on outreach_entries (advisor_id) where advisor_id is not null;

-- One statement per advisor per month. `lines` holds one entry per property:
-- { key, ownerId, ownerName, propertyId, address, reservations, gross, commission,
--   invoicePaidAt, paidAt, paidReference }
-- A line is pending until the client's management invoice for that month is
-- marked paid, payable for 10 days after that, then paid.
create table if not exists advisor_commission_statements (
  id text primary key,
  advisor_id text not null references advisors(id) on delete cascade,
  period text not null,                             -- 'YYYY-MM'
  commission_rate numeric not null default 5,
  lines jsonb not null default '[]'::jsonb,
  gross_total numeric not null default 0,
  commission_total numeric not null default 0,
  paid_total numeric not null default 0,
  generated_at timestamptz not null default now(),
  sent_at timestamptz,
  note text,
  unique (advisor_id, period)
);
create index if not exists advisor_statements_advisor_idx on advisor_commission_statements (advisor_id, period);

-- RLS: same posture as the rest of the CRM — signed-in CRM users may read and
-- write; the advisor portal goes through token-checked API endpoints that use
-- the service-role key.
do $$
declare t text;
begin
  foreach t in array array['advisors', 'advisor_commission_statements'] loop
    execute format('alter table public.%I enable row level security', t);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'authenticated_all') then
      execute format('create policy "authenticated_all" on public.%I for all to authenticated using (true) with check (true)', t);
    end if;
  end loop;
end $$;
