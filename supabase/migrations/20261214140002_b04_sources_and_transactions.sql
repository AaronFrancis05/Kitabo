-- B04 · migration 2 of 3: sources, transactions, transaction_sources, categorization_rules (+ RLS),
-- ledger triggers and the transaction audit trigger.
-- Plan: plans/B04-schema-2-rls.md. Specs: domain.md §4–9, §16; flows §9, §10; SEC-13, SEC-25, SEC-30.
-- Writes are system paths (service role). Users update review fields of transactions only.

-- ---------------------------------------------------------------- sources (uploaded files), domain.md §6
create table public.sources (
  id                     uuid primary key default gen_random_uuid(),
  business_id            uuid not null references public.businesses (id) on delete cascade,
  kind                   public.source_kind not null,
  storage_path           text,
  sha256                 text check (sha256 ~ '^[0-9a-f]{64}$'),
  mime                   text not null check (mime ~ '^[a-z]+/[a-z0-9.+-]+$'),
  bytes                  bigint check (bytes > 0),
  status                 public.source_status not null default 'received',
  received_via           text not null check (received_via in ('whatsapp', 'web')),
  retention_delete_after date,   -- set by the extraction job (B20); N is Q16
  parsed_at              timestamptz,
  error                  text check (char_length(error) <= 500),
  created_by             uuid references public.profiles (id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (business_id, id),
  -- SEC-30: the path is <business_id>/<uuid>[.ext], never user-chosen.
  check (storage_path ~ ('^' || business_id::text
         || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]{1,5})?$')),
  check (status in ('received', 'duplicate') or (storage_path is not null and sha256 is not null))
);
create unique index sources_sha256 on public.sources (business_id, sha256)
  where status <> 'duplicate';
create trigger sources_set_updated_at before update on public.sources
  for each row execute function private.set_updated_at();

-- Source state machine, flows.md §10 (invariant 9).
create function private.sources_status_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('received', 'duplicate') then
      raise exception 'a source starts as received or duplicate, not %', new.status using errcode = '23514';
    end if;
    return new;
  end if;
  if new.business_id <> old.business_id then
    raise exception 'a source cannot move to another business' using errcode = '23514';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'received'       and new.status in ('stored', 'duplicate'))
    or (old.status = 'stored'         and new.status in ('needs_password', 'extracting'))
    or (old.status = 'needs_password' and new.status = 'stored')
    or (old.status = 'extracting'     and new.status in ('extracted', 'failed'))
    or (old.status = 'extracted'      and new.status = 'purged')
    or (old.status = 'failed'         and new.status = 'extracting')
  ) then
    raise exception 'source status % → % is not allowed (flows §10)', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger sources_status_guard before insert or update on public.sources
  for each row execute function private.sources_status_guard();

-- ---------------------------------------------------------------- transactions, domain.md §4, §5, §7, §16
create table public.transactions (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null references public.businesses (id) on delete cascade,
  account_id          uuid not null,
  kind                public.txn_kind not null,
  direction           public.txn_direction not null,
  amount_minor        bigint not null check (amount_minor > 0),                   -- §16.1
  currency            char(3) not null check (currency ~ '^[A-Z]{3}$'),
  occurred_at         timestamptz not null,
  business_date       date not null,                -- set by transactions_guard (invariant 4)
  description         text check (char_length(description) <= 200),
  external_ref        text check (external_ref <> '' and char_length(external_ref) <= 64),
  line_fingerprint    text check (line_fingerprint ~ '^[0-9a-f]{64}$'),
  balance_after_minor bigint,                       -- a balance: may be 0 or negative
  transfer_group_id   uuid,
  category_id         uuid,
  counterparty_id     uuid,
  confidence_bp       smallint not null check (confidence_bp between 0 and 10000), -- invariant 3, 7
  confidence_signals  jsonb not null default '{}' check (jsonb_typeof(confidence_signals) = 'object'),
  status              public.txn_status not null,
  merged_into_id      uuid,
  efris_fdn           text check (efris_fdn <> ''),
  extractor_version   text not null check (extractor_version <> ''),               -- invariant 5
  prompt_version      text not null check (prompt_version <> ''),                  -- 'none' if no model
  captured_by         uuid references public.profiles (id) on delete set null,     -- null = system
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, account_id)      references public.accounts (business_id, id),
  foreign key (business_id, category_id)     references public.categories (business_id, id),
  foreign key (business_id, counterparty_id) references public.counterparties (business_id, id),
  foreign key (business_id, merged_into_id)  references public.transactions (business_id, id),
  -- §16.3: only the kind/direction combinations of §4.
  constraint transactions_kind_direction check (
    not (direction = 'in'  and kind in ('drawing', 'loan_repayment'))
    and not (direction = 'out' and kind in ('other_income', 'capital_in', 'loan_in'))
  ),
  -- §4, §16.2: a transfer always belongs to a pair.
  constraint transactions_transfer_group check ((kind = 'transfer') = (transfer_group_id is not null)),
  -- §16.4: a refund to a customer can't be confirmed without knowing the customer.
  constraint transactions_refund_counterparty check (
    not (kind = 'sale' and direction = 'out' and status = 'confirmed') or counterparty_id is not null
  ),
  -- §16.6
  constraint transactions_merged check (
    (status = 'merged') = (merged_into_id is not null) and merged_into_id is distinct from id
  )
);
-- §7 de-duplication keys (invariant 8).
create unique index transactions_external_ref on public.transactions (business_id, account_id, external_ref)
  where external_ref is not null;
create unique index transactions_line_fingerprint on public.transactions (business_id, account_id, line_fingerprint)
  where line_fingerprint is not null;
create index transactions_business_date on public.transactions (business_id, business_date desc);
create index transactions_needs_review on public.transactions (business_id) where status = 'needs_review';
create index transactions_account on public.transactions (business_id, account_id);
create index transactions_category on public.transactions (business_id, category_id) where category_id is not null;
create index transactions_counterparty on public.transactions (business_id, counterparty_id) where counterparty_id is not null;
create index transactions_merged_into on public.transactions (business_id, merged_into_id) where merged_into_id is not null;
create index transactions_transfer_group on public.transactions (transfer_group_id) where transfer_group_id is not null;
create index transactions_captured_by on public.transactions (captured_by) where captured_by is not null;
create trigger transactions_set_updated_at before update on public.transactions
  for each row execute function private.set_updated_at();

-- Row rules that need other rows: business_date, currency, category kinds, status edges, merges.
create function private.transactions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tz       text;
  v_currency char(3);
  v_kinds    public.txn_kind[];
begin
  if tg_op = 'UPDATE' then
    if old.status = 'merged' then
      raise exception 'a merged transaction is final' using errcode = '23514';
    end if;
    if new.business_id <> old.business_id then
      raise exception 'a transaction cannot move to another business' using errcode = '23514';
    end if;
  end if;

  select b.timezone, b.base_currency into v_tz, v_currency
    from public.businesses b where b.id = new.business_id;
  -- Invariant 4: the business date is derived, never written.
  new.business_date := (new.occurred_at at time zone v_tz)::date;
  -- §16.1 (v1): one currency per business.
  if new.currency <> v_currency then
    raise exception 'currency % is not the business currency %', new.currency, v_currency
      using errcode = '23514';
  end if;

  -- §16.7
  if new.category_id is not null then
    select c.allowed_kinds into v_kinds from public.categories c
     where c.business_id = new.business_id and c.id = new.category_id;
    if not (new.kind = any (v_kinds)) then
      raise exception 'category does not allow kind %', new.kind using errcode = '23514';
    end if;
  end if;

  -- Status, flows.md §9 (invariant 9) and invariant 7.
  if tg_op = 'INSERT' then
    if new.status not in ('needs_review', 'confirmed') then
      raise exception 'a transaction starts as needs_review or confirmed' using errcode = '23514';
    end if;
    if new.status = 'confirmed' and new.confidence_bp < 8000 then
      raise exception 'confidence % bp is below 8000: it must start in needs_review', new.confidence_bp
        using errcode = '23514';
    end if;
  elsif new.status is distinct from old.status and not (
       (old.status = 'needs_review' and new.status in ('confirmed', 'rejected', 'merged'))
    or (old.status = 'confirmed'    and new.status in ('needs_review', 'merged'))
    or (old.status = 'rejected'     and new.status = 'needs_review')
  ) then
    raise exception 'transaction status % → % is not allowed (flows §9)', old.status, new.status
      using errcode = '23514';
  end if;

  -- §16.6: the target of a merge is not itself merged, and nothing merged points at a row being merged.
  if new.status = 'merged' and (tg_op = 'INSERT' or old.status <> 'merged') then
    if exists (select 1 from public.transactions t
                where t.business_id = new.business_id and t.id = new.merged_into_id and t.status = 'merged') then
      raise exception 'cannot merge into a merged transaction' using errcode = '23514';
    end if;
    if exists (select 1 from public.transactions t
                where t.business_id = new.business_id and t.merged_into_id = new.id) then
      raise exception 'other transactions are merged into this one; repoint them first' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger transactions_guard before insert or update on public.transactions
  for each row execute function private.transactions_guard();

-- ---------------------------------------------------------------- transaction_sources (proof), domain.md §6
create table public.transaction_sources (
  business_id    uuid not null references public.businesses (id) on delete cascade,
  transaction_id uuid not null,
  source_id      uuid not null,
  locator        jsonb not null,
  -- The 1-line text kept after the raw file is purged. Backstop against an unmasked phone (invariant 12).
  excerpt        text check (char_length(excerpt) <= 200
                         and excerpt !~ '(^|[^0-9])(\+?256|0)7[0-9]{8}([^0-9]|$)'),
  created_at     timestamptz not null default now(),
  primary key (transaction_id, source_id),
  foreign key (business_id, transaction_id) references public.transactions (business_id, id) on delete cascade,
  foreign key (business_id, source_id)      references public.sources (business_id, id)
);
create index transaction_sources_source on public.transaction_sources (business_id, source_id);
create index transaction_sources_business on public.transaction_sources (business_id);

-- The 4 locator shapes of domain.md §6.
create function private.locator_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when pg_catalog.jsonb_typeof(p) <> 'object' then false
    when p ? 'line' then                                    -- statement {page, line}
      p ?& array['page', 'line'] and (select count(*) from pg_catalog.jsonb_object_keys(p)) = 2
      and pg_catalog.jsonb_typeof(p -> 'page') = 'number' and pg_catalog.jsonb_typeof(p -> 'line') = 'number'
    when p ? 'bbox' then                                    -- image {bbox:[x,y,w,h], page}
      p ?& array['bbox', 'page'] and (select count(*) from pg_catalog.jsonb_object_keys(p)) = 2
      and pg_catalog.jsonb_typeof(p -> 'bbox') = 'array' and pg_catalog.jsonb_array_length(p -> 'bbox') = 4
      and not exists (select 1 from pg_catalog.jsonb_array_elements(p -> 'bbox') e
                       where pg_catalog.jsonb_typeof(e) <> 'number' or (e #>> '{}')::numeric not between 0 and 1)
    when p ? 'start_ms' then                                -- voice {start_ms, end_ms}
      p ?& array['start_ms', 'end_ms'] and (select count(*) from pg_catalog.jsonb_object_keys(p)) = 2
      and (p ->> 'start_ms')::numeric >= 0 and (p ->> 'end_ms')::numeric > (p ->> 'start_ms')::numeric
    when p ? 'char_start' then                              -- text {char_start, char_end}
      p ?& array['char_start', 'char_end'] and (select count(*) from pg_catalog.jsonb_object_keys(p)) = 2
      and (p ->> 'char_start')::numeric >= 0 and (p ->> 'char_end')::numeric > (p ->> 'char_start')::numeric
    else false
  end
$$;
alter table public.transaction_sources
  add constraint transaction_sources_locator check (private.locator_valid(locator));

-- ---------------------------------------------------------------- deferred ledger checks (run at COMMIT)
-- §16.5 / invariant 5: every non-merged transaction has at least one proof row.
create function private.transactions_have_source()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_txn uuid;
begin
  if tg_table_name = 'transactions' then
    v_txn := new.id;
  else
    v_txn := old.transaction_id;
  end if;
  if exists (select 1 from public.transactions t where t.id = v_txn and t.status <> 'merged')
     and not exists (select 1 from public.transaction_sources s where s.transaction_id = v_txn) then
    raise exception 'transaction % has no source (invariant 5)', v_txn using errcode = '23514';
  end if;
  return null;
end;
$$;
create constraint trigger transactions_have_source
  after insert or update on public.transactions
  deferrable initially deferred
  for each row execute function private.transactions_have_source();
create constraint trigger transaction_sources_keep_one
  after update or delete on public.transaction_sources
  deferrable initially deferred
  for each row execute function private.transactions_have_source();

-- §16.2 / invariant 6: each transfer group is exactly one out and one in leg, equal amount and
-- currency, on different accounts (merged legs don't count).
create function private.transfer_pair_ok()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_groups uuid[] := '{}';
  v_group  uuid;
  v_ok     boolean;
begin
  if tg_op <> 'DELETE' then
    v_groups := v_groups || new.transfer_group_id;
  end if;
  if tg_op <> 'INSERT' then
    v_groups := v_groups || old.transfer_group_id;
  end if;
  foreach v_group in array v_groups loop
    continue when v_group is null;
    select count(*) = 2
       and count(*) filter (where direction = 'out') = 1
       and count(distinct amount_minor) = 1
       and count(distinct currency) = 1
       and count(distinct account_id) = 2
       and bool_and(kind = 'transfer')
      into v_ok
      from public.transactions
     where transfer_group_id = v_group and status <> 'merged';
    -- A group with no live legs left (all merged or deleted) is fine.
    if not v_ok and exists (select 1 from public.transactions
                             where transfer_group_id = v_group and status <> 'merged') then
      raise exception 'transfer group % is not a valid pair (invariant 6)', v_group using errcode = '23514';
    end if;
  end loop;
  return null;
end;
$$;
create constraint trigger transactions_transfer_pair
  after insert or update or delete on public.transactions
  deferrable initially deferred
  for each row execute function private.transfer_pair_ok();

-- ---------------------------------------------------------------- audit of transaction edits (domain.md §5)
-- Writes the changed columns only. Money (*_minor) goes in as strings (invariant 3).
-- SECURITY DEFINER so it can insert into audit_log, which no user may write directly (SEC-27).
create function private.transactions_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after  jsonb;
  v_uid    uuid := private.jwt_sub();
begin
  select pg_catalog.jsonb_object_agg(o.key, case when o.key like '%\_minor' then pg_catalog.to_jsonb(o.value #>> '{}') else o.value end),
         pg_catalog.jsonb_object_agg(n.key, case when n.key like '%\_minor' then pg_catalog.to_jsonb(n.value #>> '{}') else n.value end)
    into v_before, v_after
    from pg_catalog.jsonb_each(pg_catalog.to_jsonb(old)) o
    join pg_catalog.jsonb_each(pg_catalog.to_jsonb(new)) n using (key)
   where o.value is distinct from n.value
     and o.key <> 'updated_at';
  if v_before is null then
    return null;  -- nothing changed
  end if;
  insert into public.audit_log (business_id, actor_id, actor_kind, action, entity, entity_id, before, after)
  values (new.business_id, v_uid, case when v_uid is null then 'system' else 'user' end,
          'transaction.updated', 'transaction', new.id::text, v_before, v_after);
  return null;
end;
$$;
create trigger transactions_audit after update on public.transactions
  for each row execute function private.transactions_audit();

-- ---------------------------------------------------------------- categorization_rules, domain.md §9
create table public.categorization_rules (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  priority        integer not null default 100 check (priority between 0 and 10000),
  match           jsonb not null check (jsonb_typeof(match) = 'object' and match <> '{}'),
  set_kind        public.txn_kind,
  set_category_id uuid,
  hits            integer not null default 0 check (hits >= 0),
  last_hit_at     timestamptz,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  foreign key (business_id, set_category_id) references public.categories (business_id, id),
  check (set_kind is not null or set_category_id is not null)
);
create index categorization_rules_business on public.categorization_rules (business_id, priority);
create index categorization_rules_category on public.categorization_rules (business_id, set_category_id)
  where set_category_id is not null;
create trigger categorization_rules_set_updated_at before update on public.categorization_rules
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- function grants, then owners (V57)
revoke execute on function private.sources_status_guard(), private.transactions_guard(),
  private.transactions_have_source(), private.transfer_pair_ok(), private.transactions_audit()
  from public, anon, authenticated;
-- locator_valid runs inside a CHECK as whoever writes; keep it callable by the writers.
revoke execute on function private.locator_valid(jsonb) from public, anon;
grant execute on function private.locator_valid(jsonb) to authenticated, service_role;

grant insert on public.audit_log to kitabo_definer;  -- already granted in B03; repeated for clarity
grant create on schema private to kitabo_definer;
alter function private.transactions_audit() owner to kitabo_definer;
revoke create on schema private from kitabo_definer;

-- ---------------------------------------------------------------- table grants
revoke all on public.sources, public.transactions, public.transaction_sources, public.categorization_rules
  from anon, authenticated;

grant select on public.sources to authenticated;
grant select on public.transactions to authenticated;
grant update (status, kind, category_id, counterparty_id) on public.transactions to authenticated;
grant select on public.transaction_sources to authenticated;
grant select, delete on public.categorization_rules to authenticated;
grant insert (business_id, priority, match, set_kind, set_category_id, created_by)
  on public.categorization_rules to authenticated;
grant update (priority, match, set_kind, set_category_id) on public.categorization_rules to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.sources              enable row level security;
alter table public.transactions         enable row level security;
alter table public.transaction_sources  enable row level security;
alter table public.categorization_rules enable row level security;

create policy sources_select on public.sources for select to authenticated
  using (private.is_member(business_id, '{owner,staff,accountant}'));

create policy transactions_select on public.transactions for select to authenticated
  using (private.is_member(business_id, '{owner,staff,accountant}'));
-- Owner and accountant answer any review item; staff only the ones they captured (domain.md §2).
create policy transactions_update on public.transactions for update to authenticated
  using (
    private.is_member(business_id, '{owner,accountant}')
    or (captured_by = (select auth.uid()) and private.is_member(business_id, '{staff}'))
  )
  with check (
    private.is_member(business_id, '{owner,accountant}')
    or (captured_by = (select auth.uid()) and private.is_member(business_id, '{staff}'))
  );

create policy transaction_sources_select on public.transaction_sources for select to authenticated
  using (private.is_member(business_id, '{owner,staff,accountant}'));

create policy categorization_rules_select on public.categorization_rules for select to authenticated
  using (private.is_member(business_id, '{owner,accountant}'));
create policy categorization_rules_insert on public.categorization_rules for insert to authenticated
  with check (private.is_member(business_id, '{owner,accountant}')
              and created_by = (select auth.uid()));
create policy categorization_rules_update on public.categorization_rules for update to authenticated
  using (private.is_member(business_id, '{owner,accountant}'))
  with check (private.is_member(business_id, '{owner,accountant}'));
create policy categorization_rules_delete on public.categorization_rules for delete to authenticated
  using (private.is_member(business_id, '{owner,accountant}'));
