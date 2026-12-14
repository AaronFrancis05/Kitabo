-- B04 · migration 1 of 3: enums, accounts, categories, counterparties (+ RLS).
-- Plan: plans/B04-schema-2-rls.md. Specs: domain.md §3, §4, §9, §15, §16; flows §9, §10; SEC-13, SEC-25.
-- Every child row references its parent by (business_id, id), so no row can point at another
-- tenant's row, even through the service role (which bypasses RLS).

-- ---------------------------------------------------------------- enums
create type public.account_kind     as enum ('mobile_money', 'cash', 'bank');
create type public.account_provider as enum ('mtn_momo', 'airtel_money');
create type public.txn_kind as enum (
  'sale', 'other_income', 'stock_purchase', 'expense', 'fee',
  'transfer', 'drawing', 'capital_in', 'loan_in', 'loan_repayment'
);
create type public.txn_direction as enum ('in', 'out');
create type public.txn_status    as enum ('needs_review', 'confirmed', 'rejected', 'merged');
create type public.source_kind   as enum (
  'momo_statement', 'airtel_statement', 'bank_statement', 'receipt_image',
  'voice_note', 'text_message', 'sms_forward', 'manual_web'
);
create type public.source_status as enum (   -- flows.md §10
  'received', 'stored', 'duplicate', 'needs_password', 'extracting', 'extracted', 'failed', 'purged'
);

-- ---------------------------------------------------------------- accounts (wallets), domain.md §3
create table public.accounts (
  id                    uuid primary key default gen_random_uuid(),
  business_id           uuid not null references public.businesses (id) on delete cascade,
  kind                  public.account_kind not null,
  provider              public.account_provider,
  display_name          text not null check (char_length(btrim(display_name)) between 1 and 60),
  msisdn_hash           text check (msisdn_hash <> ''),                          -- HMAC (SEC-14)
  msisdn_masked         text check (msisdn_masked ~ '^[0-9]{4}X{5}[0-9]{3}$'),   -- 2567XXXXX123
  currency              char(3) not null default 'UGX' check (currency ~ '^[A-Z]{3}$'),
  opening_balance_minor bigint not null default 0,  -- a balance, not an amount: may be 0 or negative
  opening_balance_date  date,
  archived_at           timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (business_id, id),
  check ((provider is not null) = (kind = 'mobile_money')),
  check ((msisdn_hash is null) = (msisdn_masked is null))
);
create unique index accounts_one_cash on public.accounts (business_id)
  where kind = 'cash' and archived_at is null;
create unique index accounts_wallet on public.accounts (business_id, provider, msisdn_hash)
  where msisdn_hash is not null;
create trigger accounts_set_updated_at before update on public.accounts
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- categories, domain.md §9
-- Per-business copies of the country pack's categories (is_custom = false) plus the business's own.
-- Codes are never reused: rows are archived, never deleted.
create table public.categories (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  code          text not null check (code ~ '^[a-z][a-z0-9_]{0,47}$'),
  name_en       text not null check (char_length(btrim(name_en)) between 1 and 60),
  name_lg       text check (char_length(btrim(name_lg)) between 1 and 60),
  allowed_kinds public.txn_kind[] not null check (cardinality(allowed_kinds) > 0),
  is_custom     boolean not null default true,  -- user inserts can't set it; seed_categories sets false
  archived_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, code)
);
create trigger categories_set_updated_at before update on public.categories
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- counterparties, domain.md §9
create table public.counterparties (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  phone_hash   text check (phone_hash <> ''),
  phone_masked text check (phone_masked ~ '^[0-9]{4}X+[0-9]{3}$'),
  kind_hint    public.txn_kind,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (business_id, id),
  check ((phone_hash is null) = (phone_masked is null))
);
create unique index counterparties_phone on public.counterparties (business_id, phone_hash)
  where phone_hash is not null;
create trigger counterparties_set_updated_at before update on public.counterparties
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- seed_categories (system path)
-- Copies a country pack's categories into a business. The pack is data passed in by the caller
-- (packages/country-packs/<cc>/categories.json), never SQL literals (invariant 14).
-- p_pack: [{"code": "...", "name_en": "...", "name_lg": "...", "allowed_kinds": ["sale", ...]}, ...]
-- Idempotent: codes already present are skipped. Returns the number of rows added.
create function private.seed_categories(p_business_id uuid, p_pack jsonb)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_added integer;
begin
  if pg_catalog.jsonb_typeof(p_pack) is distinct from 'array' then
    raise exception 'seed_categories: the pack must be a JSON array' using errcode = '22023';
  end if;

  insert into public.categories (business_id, code, name_en, name_lg, allowed_kinds, is_custom)
  select p_business_id,
         c ->> 'code',
         c ->> 'name_en',
         c ->> 'name_lg',
         array(select pg_catalog.jsonb_array_elements_text(c -> 'allowed_kinds'))::public.txn_kind[],
         false
    from pg_catalog.jsonb_array_elements(p_pack) as c
  on conflict (business_id, code) do nothing;

  get diagnostics v_added = row_count;
  return v_added;
end;
$$;
revoke execute on function private.seed_categories(uuid, jsonb) from public, anon, authenticated;
grant execute on function private.seed_categories(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------- grants
-- Supabase's defaults grant everything to anon and authenticated; start from nothing.
revoke all on public.accounts, public.categories, public.counterparties from anon, authenticated;

grant select on public.accounts to authenticated;
grant update (display_name, archived_at) on public.accounts to authenticated;

grant select on public.categories to authenticated;
grant insert (business_id, code, name_en, name_lg, allowed_kinds) on public.categories to authenticated;
grant update (name_en, name_lg, archived_at) on public.categories to authenticated;

grant select on public.counterparties to authenticated;
grant update (display_name) on public.counterparties to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.accounts       enable row level security;
alter table public.categories     enable row level security;
alter table public.counterparties enable row level security;

-- sacco_viewer sees none of the books (domain.md §2): only reports shared with them (B26).
create policy accounts_select on public.accounts for select to authenticated
  using (private.is_member(business_id, '{owner,staff,accountant}'));
create policy accounts_update on public.accounts for update to authenticated
  using (private.is_member(business_id, '{owner}'))
  with check (private.is_member(business_id, '{owner}'));

create policy categories_select on public.categories for select to authenticated
  using (private.is_member(business_id, '{owner,staff,accountant}'));
create policy categories_insert on public.categories for insert to authenticated
  with check (is_custom and private.is_member(business_id, '{owner,accountant}'));
create policy categories_update on public.categories for update to authenticated
  using (is_custom and private.is_member(business_id, '{owner,accountant}'))
  with check (is_custom and private.is_member(business_id, '{owner,accountant}'));

create policy counterparties_select on public.counterparties for select to authenticated
  using (private.is_member(business_id, '{owner,staff,accountant}'));
create policy counterparties_update on public.counterparties for update to authenticated
  using (private.is_member(business_id, '{owner,staff,accountant}'))
  with check (private.is_member(business_id, '{owner,staff,accountant}'));
