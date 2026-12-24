-- B31 · answers to the owner's questions in chat: one read of a shop's books for a period, and the gate that lets
-- only the owner, by their own message, ask for it (plans/B31-owner-questions.md; SEC-20, SEC-26).
-- Invariants: 1 (the shop comes from the sender's link), 3 (sums as text), 4 (dates are passed in), 5 (confirmed rows only).
-- No table and no column. When B24 resumes, private.weekly_facts should read private.period_facts, so the
-- inclusion rule exists once.

-- The books of one shop from p_start to p_end, both included. Null for an unknown shop.
--   sums      confirmed rows, per kind, direction and category code; money as text (V37)
--   waiting   payments that need an answer, with their plain amounts added up; both legs of a transfer count once
--   latest    the date of the newest confirmed row, in or out of the period
create function private.period_facts(p_business uuid, p_start date, p_end date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'currency', b.base_currency,
    'sums', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                    'kind', s.kind, 'direction', s.direction, 'category', s.category, 'total', s.total)
                                  order by s.kind, s.direction, s.category)
        from (select t.kind, t.direction, coalesce(c.code, 'uncategorised') as category,
                     pg_catalog.sum(t.amount_minor)::text as total
                from public.transactions as t
                left join public.categories as c on c.business_id = t.business_id and c.id = t.category_id
               where t.business_id = b.id and t.status = 'confirmed'
                 and t.business_date between p_start and p_end
               group by t.kind, t.direction, coalesce(c.code, 'uncategorised')) as s), '[]'::jsonb),
    'waiting', o.items,
    'waiting_total', o.total,
    'latest', (select pg_catalog.max(t.business_date) from public.transactions as t
                where t.business_id = b.id and t.status = 'confirmed'))
    from public.businesses as b
    cross join lateral (
      select pg_catalog.count(*) as items, coalesce(pg_catalog.sum(i.amount), 0)::text as total
        from (select pg_catalog.max(t.amount_minor) as amount
                from public.transactions as t
               where t.business_id = b.id and t.status = 'needs_review'
                 and t.business_date between p_start and p_end
               group by coalesce(t.transfer_group_id, t.id)) as i) as o
   where b.id = p_business;
$$;

-- What an owner may hear about their shop. The shop comes from the sender's own link, never from the caller, and
-- the message must be the sender's (SEC-26).
--   {result: not_owner}            any other role, or a number that isn't connected: no figure
--   {result: ok, ...period_facts}
create function private.owner_facts(p_wa_user text, p_inbound uuid, p_start date, p_end date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 365 then
    raise exception 'owner_facts: a period of 1 to 366 days is required' using errcode = '22023';
  end if;
  if not exists (select 1 from private.inbound_messages as i where i.id = p_inbound and i.wa_user_id = p_wa_user) then
    raise exception 'owner_facts: the sender''s own message is required' using errcode = '22023';
  end if;
  select o.business_id into v_business
    from private.wa_onboarding as o
    join public.memberships as m on m.business_id = o.business_id and m.profile_id = o.profile_id and m.role = 'owner'
   where o.wa_user_id = p_wa_user and o.state in ('first_upload', 'active');
  if v_business is null then
    return pg_catalog.jsonb_build_object('result', 'not_owner');
  end if;
  return pg_catalog.jsonb_build_object('result', 'ok') || private.period_facts(v_business, p_start, p_end);
end;
$$;

-- ---------------------------------------------------------------- Data API wrapper (invoker, service_role only)
create function public.owner_facts(p_wa_user text, p_inbound uuid, p_start date, p_end date)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.owner_facts(p_wa_user, p_inbound, p_start, p_end); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)
revoke execute on function
  private.period_facts(uuid, date, date),
  private.owner_facts(text, uuid, date, date),
  public.owner_facts(text, uuid, date, date)
  from public, anon, authenticated, service_role;
grant execute on function private.owner_facts(text, uuid, date, date), public.owner_facts(text, uuid, date, date) to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B23)
alter function private.period_facts(uuid, date, date) owner to kitabo_definer;
alter function private.owner_facts(text, uuid, date, date) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
