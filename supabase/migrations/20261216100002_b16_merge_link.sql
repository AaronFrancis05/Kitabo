-- B16 · migration 2 of 2: merge two rows that are one event, and link two rows that are one transfer.
-- Plan: plans/B16-dedup-linking.md. Specs: domain.md §4, §7, §16.2, §16.5, §16.6; flows.md §9; ADR-0017.
-- The pure planner (packages/domain/src/dedupe.ts) decides; these functions only write, atomically.
-- System paths only: the extraction job (B20) calls them with the secret key and passes p_business
-- from the job row (invariant 1). SECURITY INVOKER: service_role already writes these tables, so the
-- functions need no rights of their own. The deferred proof and pair triggers check the end state.
-- Both are idempotent (invariant 8): run twice, the second call changes nothing and returns the same id.

-- ---------------------------------------------------------------- merge_transaction
-- p_from is the same event as p_into: its proof moves onto p_into, then p_from becomes merged.
create function private.merge_transaction(p_business uuid, p_from uuid, p_into uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_from public.transactions;
  v_into public.transactions;
  v_cat  uuid;
begin
  if p_business is null or p_from is null or p_into is null then
    raise exception 'merge_transaction: arguments are required' using errcode = '22004';
  end if;
  if p_from = p_into then
    raise exception 'merge_transaction: a transaction cannot merge into itself' using errcode = '22023';
  end if;

  -- Lock both rows in id order, so two merges on the same pair can't deadlock.
  perform 1 from public.transactions t
   where t.business_id = p_business and t.id in (p_from, p_into)
   order by t.id for update;
  select * into v_from from public.transactions t where t.business_id = p_business and t.id = p_from;
  select * into v_into from public.transactions t where t.business_id = p_business and t.id = p_into;
  if v_from.id is null or v_into.id is null then
    raise exception 'merge_transaction: transaction not found in this business' using errcode = 'P0002';
  end if;

  -- Idempotent: already merged into this target.
  if v_from.status = 'merged' and v_from.merged_into_id = p_into then
    return p_into;
  end if;
  if v_from.status = 'merged' then
    raise exception 'merge_transaction: % is already merged elsewhere', p_from using errcode = '22023';
  end if;
  if v_into.status = 'merged' then
    raise exception 'merge_transaction: cannot merge into a merged transaction' using errcode = '22023';
  end if;
  if v_from.status not in ('needs_review', 'confirmed') then
    raise exception 'merge_transaction: a % transaction cannot be merged (flows §9)', v_from.status
      using errcode = '22023';
  end if;
  -- ADR-0017: never merge two different movements. Amounts compared as bigint (invariant 3).
  if v_from.amount_minor <> v_into.amount_minor or v_from.currency <> v_into.currency
     or v_from.direction <> v_into.direction then
    raise exception 'merge_transaction: amount, currency and direction must be equal' using errcode = '22023';
  end if;

  -- An implied transfer leg replaced by the real row: the real row takes over the group (domain.md §4).
  if v_from.transfer_group_id is not null then
    if v_into.transfer_group_id is not null and v_into.transfer_group_id <> v_from.transfer_group_id then
      raise exception 'merge_transaction: both rows belong to different transfer groups' using errcode = '22023';
    end if;
    if v_into.transfer_group_id is null then
      select c.id into v_cat from public.categories c
       where c.business_id = p_business and c.code = 'own_transfer';
      update public.transactions
         set kind = 'transfer', transfer_group_id = v_from.transfer_group_id, category_id = v_cat
       where business_id = p_business and id = p_into;
    end if;
  end if;

  -- Invariant 5: the proof moves before the row becomes merged.
  insert into public.transaction_sources (business_id, transaction_id, source_id, locator, excerpt)
  select s.business_id, p_into, s.source_id, s.locator, s.excerpt
    from public.transaction_sources s
   where s.business_id = p_business and s.transaction_id = p_from
  on conflict (transaction_id, source_id) do nothing;
  delete from public.transaction_sources s where s.business_id = p_business and s.transaction_id = p_from;

  update public.transactions
     set status = 'merged', merged_into_id = p_into
   where business_id = p_business and id = p_from;
  return p_into;
end;
$$;

-- ---------------------------------------------------------------- link_transfer
-- An out on one own account and an in on another are one transfer (two provider IDs, V76).
create function private.link_transfer(p_business uuid, p_out uuid, p_in uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_out   public.transactions;
  v_in    public.transactions;
  v_cat   uuid;
  v_group uuid;
begin
  if p_business is null or p_out is null or p_in is null then
    raise exception 'link_transfer: arguments are required' using errcode = '22004';
  end if;

  perform 1 from public.transactions t
   where t.business_id = p_business and t.id in (p_out, p_in)
   order by t.id for update;
  select * into v_out from public.transactions t where t.business_id = p_business and t.id = p_out;
  select * into v_in  from public.transactions t where t.business_id = p_business and t.id = p_in;
  if v_out.id is null or v_in.id is null then
    raise exception 'link_transfer: transaction not found in this business' using errcode = 'P0002';
  end if;

  -- Idempotent: already this pair.
  if v_out.transfer_group_id is not null and v_out.transfer_group_id = v_in.transfer_group_id then
    return v_out.transfer_group_id;
  end if;
  if v_out.transfer_group_id is not null or v_in.transfer_group_id is not null then
    raise exception 'link_transfer: a leg already belongs to another transfer' using errcode = '22023';
  end if;
  if v_out.status not in ('needs_review', 'confirmed') or v_in.status not in ('needs_review', 'confirmed') then
    raise exception 'link_transfer: only live transactions can be linked' using errcode = '22023';
  end if;
  if v_out.direction <> 'out' or v_in.direction <> 'in' then
    raise exception 'link_transfer: p_out must go out and p_in must come in' using errcode = '22023';
  end if;
  if v_out.account_id = v_in.account_id then
    raise exception 'link_transfer: the legs must be on different accounts' using errcode = '22023';
  end if;
  if v_out.amount_minor <> v_in.amount_minor or v_out.currency <> v_in.currency then
    raise exception 'link_transfer: the legs must have equal amount and currency' using errcode = '22023';
  end if;

  select c.id into v_cat from public.categories c
   where c.business_id = p_business and c.code = 'own_transfer';
  v_group := gen_random_uuid();
  update public.transactions
     set kind = 'transfer', transfer_group_id = v_group, category_id = v_cat
   where business_id = p_business and id in (p_out, p_in);
  return v_group;
end;
$$;

-- ---------------------------------------------------------------- Data API wrappers (service_role only)
create function public.merge_transaction(p_business uuid, p_from uuid, p_into uuid)
returns uuid language sql security invoker set search_path = ''
as $$ select private.merge_transaction(p_business, p_from, p_into); $$;

create function public.link_transfer(p_business uuid, p_out uuid, p_in uuid)
returns uuid language sql security invoker set search_path = ''
as $$ select private.link_transfer(p_business, p_out, p_in); $$;

revoke execute on function
  private.merge_transaction(uuid, uuid, uuid),
  private.link_transfer(uuid, uuid, uuid),
  public.merge_transaction(uuid, uuid, uuid),
  public.link_transfer(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  private.merge_transaction(uuid, uuid, uuid),
  private.link_transfer(uuid, uuid, uuid),
  public.merge_transaction(uuid, uuid, uuid),
  public.link_transfer(uuid, uuid, uuid)
  to service_role;
