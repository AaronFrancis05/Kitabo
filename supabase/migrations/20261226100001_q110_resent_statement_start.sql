-- Q110 · An old statement sent again sets its wallet's starting balance (domain.md §3). The file isn't read again:
-- the lines it left in the books hold the printed balances. No transaction is added or changed.

-- {result: "set", provider, date}: the wallet now starts on this statement's first day (also when it already did, so a
-- rerun answers the same, invariant 8). {result: "unusable"}: the lines give no start and the wallet has none.
-- {result: null}: nothing to say. The rules are plan.ts openingOp's, applied to stored lines; the earliest start wins.
create function private.statement_start_set(p_business uuid, p_source uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_accounts uuid[];
  v_clean    boolean;
  v_starts   integer;
  v_start    bigint;
  v_date     date;
  v_provider text;
  v_now      date;
begin
  if p_business is null or p_source is null then
    raise exception 'statement_start_set: arguments are required' using errcode = '22004';
  end if;
  if not exists (select 1 from public.sources as s
                  where s.business_id = p_business and s.id = p_source and s.status in ('extracted', 'purged')
                    and s.kind in ('momo_statement', 'airtel_statement', 'bank_statement')) then
    return pg_catalog.jsonb_build_object('result', null);
  end if;

  with cited as materialized (
    select t.account_id, t.business_date, t.balance_after_minor, t.confidence_signals as sig,
           (ts.locator ->> 'page')::integer as page, (ts.locator ->> 'line')::integer as line,
           case t.direction when 'in' then t.amount_minor else -t.amount_minor end as signed,
           -- The reader's marks on a row are about the source it was first read from.
           not exists (select 1 from public.transaction_sources as o
                        where o.business_id = p_business and o.transaction_id = t.id and o.created_at < ts.created_at) as first
      from public.transaction_sources as ts
      join public.transactions as t on t.business_id = ts.business_id and t.id = ts.transaction_id
      join public.accounts as a on a.business_id = t.business_id and a.id = t.account_id
     where ts.business_id = p_business and ts.source_id = p_source and a.kind <> 'cash'
       and t.confidence_signals ->> 'implied_leg' is distinct from 'true'
  ),
  -- A line and its fee are two rows with one place on the page.
  lines as (
    select c.page, c.line, pg_catalog.min(c.business_date) as day, pg_catalog.sum(c.signed) as delta,
           pg_catalog.max(c.balance_after_minor) as balance
      from cited as c group by c.page, c.line
  ),
  starts as (
    select l.day, l.balance - pg_catalog.sum(l.delta) over (order by l.page, l.line) as start,
           pg_catalog.first_value(l.day) over (order by l.page, l.line) as first_day
      from lines as l
  )
  select (select pg_catalog.array_agg(distinct c.account_id) from cited as c),
         -- Only a statement that balanced (invariant 7), in a wallet and on dates that weren't guesses.
         (select pg_catalog.bool_or(c.first and c.sig -> 'signals' @> '["balance_reconciled"]')
                 and pg_catalog.bool_and(c.page is not null and c.line is not null)
                 and not pg_catalog.bool_or(c.first and coalesce(c.sig -> 'hard_rules', '[]'::jsonb)
                       ?| array['reconciliation_failed', 'extractor:account_ambiguous', 'extractor:date_unparsed', 'date_out_of_bounds'])
            from cited as c),
         pg_catalog.count(distinct s.start), pg_catalog.min(s.start)::bigint,
         case when pg_catalog.bool_and(s.day >= s.first_day) then pg_catalog.min(s.first_day) end
    into v_accounts, v_clean, v_starts, v_start, v_date
    from starts as s;

  if v_accounts is null then
    return pg_catalog.jsonb_build_object('result', null);
  end if;
  -- Every printed balance must lead back to the same start, or a line is missing or changed.
  if pg_catalog.cardinality(v_accounts) > 1 or v_clean is not true or v_starts <> 1 or v_date is null then
    return pg_catalog.jsonb_build_object('result', case when exists (
      select 1 from public.accounts as a
       where a.business_id = p_business and a.id = any (v_accounts) and a.opening_balance_date is null) then 'unusable' end);
  end if;

  update public.accounts as a
     set opening_balance_minor = v_start, opening_balance_date = v_date
   where a.business_id = p_business and a.id = v_accounts[1]
     and (a.opening_balance_date is null or a.opening_balance_date > v_date);
  select a.provider, a.opening_balance_date into v_provider, v_now
    from public.accounts as a where a.business_id = p_business and a.id = v_accounts[1];
  if v_now is distinct from v_date then
    return pg_catalog.jsonb_build_object('result', null); -- it already starts earlier
  end if;
  return pg_catalog.jsonb_build_object('result', 'set', 'provider', v_provider, 'date', v_date);
end;
$$;

create function public.statement_start_set(p_business uuid, p_source uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.statement_start_set(p_business, p_source); $$;

revoke all on function private.statement_start_set(uuid, uuid), public.statement_start_set(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.statement_start_set(uuid, uuid), public.statement_start_set(uuid, uuid) to service_role;
