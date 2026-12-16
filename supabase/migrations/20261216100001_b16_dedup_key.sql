-- B16 · migration 1 of 2: the de-duplication key of ADR-0017.
-- Plan: plans/B16-dedup-linking.md. Specs: domain.md §7, §8; invariant 8.
-- A provider ID is the same event only on the same account, direction and leg:
--   unique (business_id, account_id, external_ref, direction, ref_leg) where external_ref is not null
-- `ref_leg` = 'fee' for a fee split out of a movement (domain.md §8), else 'main'.
-- The key columns are fixed once a row is inserted, so the key can never move under a stored row.

create type public.txn_ref_leg as enum ('main', 'fee');

alter table public.transactions
  add column ref_leg public.txn_ref_leg not null default 'main';

drop index public.transactions_external_ref;
create unique index transactions_external_ref
  on public.transactions (business_id, account_id, external_ref, direction, ref_leg)
  where external_ref is not null;

-- The B04 guard, plus one rule: external_ref, direction and ref_leg can't change after insert (ADR-0017).
create or replace function private.transactions_guard()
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
    -- ADR-0017: the de-duplication key is fixed once stored. A review changes kind and category, never these.
    if new.external_ref is distinct from old.external_ref
       or new.direction is distinct from old.direction
       or new.ref_leg is distinct from old.ref_leg then
      raise exception 'external_ref, direction and ref_leg are fixed after insert (ADR-0017)' using errcode = '23514';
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

-- create or replace keeps the B04 grants (execute revoked from public, anon, authenticated).
