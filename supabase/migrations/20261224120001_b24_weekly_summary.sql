-- B24 · the Monday summary: its switch, one row per shop and week, the gate for messages Kitabo starts,
-- the job's functions and the cron job (ADR-0050; plans/B24-monday-summary.md; SEC-26, SEC-48).
-- Invariants: 1 (shop from the job row or the sender's own link), 3 (sums as text), 4 (week and lateness from
-- the shop's timezone), 8 (one row, one job, one outbound key per shop and week), 9 (flows §14), 13.
-- Functions that depend on the clock take p_now in `private`, so pgTAP can test a Monday; the wrappers pass now().

-- ---------------------------------------------------------------- the switch (STOP / START)
-- No new grant to authenticated: F13 brings its own path. Read by everyone who can read the shop.
alter table public.businesses add column weekly_summary_enabled boolean not null default true;

-- ---------------------------------------------------------------- one row per shop and week
create table public.weekly_summaries (
  business_id uuid        not null references public.businesses (id) on delete cascade,
  week_start  date        not null check (extract(isodow from week_start) = 1),  -- the Monday the week starts on
  status      text        not null default 'queued' check (status in ('queued', 'sent', 'skipped', 'failed')),
  reason      text        check (reason in ('quiet', 'off', 'no_opt_in', 'no_link', 'late')),
  error_code  text        check (error_code ~ '^[0-9A-Za-z_]{1,32}$'),
  -- What the message says: money as strings, plus the version of the rules (invariant 3). Set once, before the first send.
  figures     jsonb       check (jsonb_typeof(figures) = 'object' and octet_length(figures::text) <= 2048),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (business_id, week_start),
  constraint weekly_summaries_reason check ((status = 'skipped') = (reason is not null)),
  constraint weekly_summaries_error check ((status = 'failed') = (error_code is not null)),
  constraint weekly_summaries_sent check (status <> 'sent' or figures is not null)
);
create trigger weekly_summaries_set_updated_at before update on public.weekly_summaries
  for each row execute function private.set_updated_at();
comment on table public.weekly_summaries is
  'B24: the Monday summary of one shop and week (flows §14). Moved only by private.weekly_* functions.';

-- Only the functions below write. service_role reads (support, tests).
revoke all on public.weekly_summaries from public, anon, authenticated, service_role;
grant select on public.weekly_summaries to authenticated, service_role;
grant select, insert, update on public.weekly_summaries to kitabo_definer;
alter table public.weekly_summaries enable row level security;
-- Reports are for the owner and the accountant (domain.md §2).
create policy weekly_summaries_select on public.weekly_summaries for select to authenticated
  using (private.is_member(business_id, '{owner,accountant}'));

-- weekly_set reads its own audit rows to spot a replayed message.
grant select (business_id, action, after) on public.audit_log to kitabo_definer;

-- B18's check was '^[a-z0-9_]{1,512}$'. Postgres allows at most 255 repetitions, so it raised an error for every
-- template name; no row can hold one yet. Same rule, written so it runs.
alter table private.outbound_messages drop constraint outbound_messages_template_name_check;
alter table private.outbound_messages add constraint outbound_messages_template_name_check
  check (template_name ~ '^[a-z0-9_]+$' and char_length(template_name) <= 512);

-- ---------------------------------------------------------------- the gate (ADR-0050)

-- Who Kitabo may write to first for this shop: its owner's own connected number, with an active wa_templates
-- opt-in. Otherwise the reason there is nobody. B27 reuses it with its own switch next to it.
create function private.wa_start_recipient(p_business uuid, out wa_user_id text, out reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  select m.profile_id into v_owner from public.memberships as m
   where m.business_id = p_business and m.role = 'owner';
  select o.wa_user_id into wa_user_id from private.wa_onboarding as o
   where o.profile_id = v_owner and o.business_id = p_business and o.state in ('first_upload', 'active');
  if wa_user_id is null then
    reason := 'no_link';
    return;
  end if;
  if not exists (select 1 from public.consents as c
                  where c.business_id = p_business and c.profile_id = v_owner
                    and c.kind = 'wa_templates' and c.revoked_at is null) then
    wa_user_id := null;
    reason := 'no_opt_in';
  end if;
end;
$$;

-- The Monday summary's switch, then the shared gate.
create function private.weekly_gate(p_business uuid, out wa_user_id text, out reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce((select b.weekly_summary_enabled from public.businesses as b where b.id = p_business), false) then
    reason := 'off';
    return;
  end if;
  select g.wa_user_id, g.reason into wa_user_id, reason from private.wa_start_recipient(p_business) as g;
end;
$$;

-- ---------------------------------------------------------------- queueing (cron only)

-- For each shop where it is Monday between 08:00 and 20:00 and the gate is open: last week's row and its job,
-- in one transaction. A rerun adds only shops with no row yet. Returns how many it queued.
create function private.weekly_enqueue(p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop  record;
  v_count integer := 0;
begin
  for v_shop in
    select b.id, (p_now at time zone b.timezone)::date - 7 as week_start
      from public.businesses as b
     where extract(isodow from (p_now at time zone b.timezone)) = 1
       and (p_now at time zone b.timezone)::time >= time '08:00'
       and (p_now at time zone b.timezone)::time <  time '20:00'
       and (private.weekly_gate(b.id)).reason is null
  loop
    insert into public.weekly_summaries (business_id, week_start) values (v_shop.id, v_shop.week_start)
    on conflict (business_id, week_start) do nothing;
    if found then
      perform private.job_enqueue('scheduled', 'weekly.summary',
        pg_catalog.jsonb_build_object('business_id', v_shop.id, 'week_start', v_shop.week_start));
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- the job's reads and moves

-- The week's confirmed sums per kind and direction (money as text, V37) and how many payments wait for an
-- answer, with their plain amounts added up, received or paid; both legs of a transfer count once. Null when no
-- summary row exists for this shop and week (SEC-26).
create function private.weekly_facts(p_business uuid, p_week_start date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'currency', b.base_currency,
    'sums', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', s.kind, 'direction', s.direction, 'total', s.total)
                                  order by s.kind, s.direction)
        from (select t.kind, t.direction, pg_catalog.sum(t.amount_minor)::text as total
                from public.transactions as t
               where t.business_id = b.id and t.status = 'confirmed'
                 and t.business_date between w.week_start and w.week_start + 6
               group by t.kind, t.direction) as s), '[]'::jsonb),
    'waiting', o.items,
    'waiting_total', o.total)
    from public.weekly_summaries as w
    join public.businesses as b on b.id = w.business_id
    cross join lateral (
      select pg_catalog.count(*) as items, coalesce(pg_catalog.sum(i.amount), 0)::text as total
        from (select pg_catalog.max(t.amount_minor) as amount
                from public.transactions as t
               where t.business_id = b.id and t.status = 'needs_review'
                 and t.business_date between w.week_start and w.week_start + 6
               group by coalesce(t.transfer_group_id, t.id)) as i) as o
   where w.business_id = p_business and w.week_start = p_week_start;
$$;

create function private.weekly_key(p_business uuid, p_week_start date)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'wk:' || p_business::text || ':' || pg_catalog.to_char(p_week_start, 'YYYY-MM-DD');
$$;

-- The last check before a send, under the row's lock: not late, switch on, number connected, opt-in active.
--   {action: skip, reason}      closed now, or closed before
--   {action: already_sent}      never send again (invariant 8)
--   {action: send, wa_user_id, figures}   the outbound row exists; figures are the stored ones
create function private.weekly_begin(p_business uuid, p_week_start date, p_figures jsonb, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.weekly_summaries;
  v_tz  text;
  v_to  text;
  v_why text;
begin
  if p_figures is null or pg_catalog.jsonb_typeof(p_figures) <> 'object' then
    raise exception 'weekly_begin: figures must be a JSON object' using errcode = '22023';
  end if;
  select * into v_row from public.weekly_summaries as w
   where w.business_id = p_business and w.week_start = p_week_start for update;
  if v_row.business_id is null then
    raise exception 'weekly_begin: no summary row for this shop and week' using errcode = '22023';
  end if;
  if v_row.status = 'sent' then
    return pg_catalog.jsonb_build_object('action', 'already_sent');
  end if;
  if v_row.status <> 'queued' then
    return pg_catalog.jsonb_build_object('action', 'skip', 'reason', coalesce(v_row.reason, v_row.status));
  end if;

  select b.timezone into v_tz from public.businesses as b where b.id = p_business;
  if (p_now at time zone v_tz) >= (p_week_start + 7) + time '20:00' then
    v_why := 'late';
  else
    select g.wa_user_id, g.reason into v_to, v_why from private.weekly_gate(p_business) as g;
  end if;
  if v_why is not null then
    update public.weekly_summaries as w set status = 'skipped', reason = v_why
     where w.business_id = p_business and w.week_start = p_week_start;
    return pg_catalog.jsonb_build_object('action', 'skip', 'reason', v_why);
  end if;

  -- First figures win, so a retry sends the same numbers.
  update public.weekly_summaries as w set figures = coalesce(w.figures, p_figures)
   where w.business_id = p_business and w.week_start = p_week_start
  returning * into v_row;
  -- A retry may find the owner on another number: the pending row follows them.
  insert into private.outbound_messages as o (idempotency_key, business_id, wa_user_id, category, template_name)
  values (private.weekly_key(p_business, p_week_start), p_business, v_to, 'utility', 'weekly_summary_v1')
  on conflict (idempotency_key) do update
     set wa_user_id = excluded.wa_user_id, updated_at = pg_catalog.now()
   where o.wa_message_id is null and o.wa_user_id <> excluded.wa_user_id;
  return pg_catalog.jsonb_build_object('action', 'send', 'wa_user_id', v_to, 'figures', v_row.figures);
end;
$$;

-- Meta accepted the template: its wamid on the outbound row and the summary to sent, together.
create function private.weekly_finish(p_business uuid, p_week_start date, p_wa_message_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.weekly_summaries as w set status = 'sent'
   where w.business_id = p_business and w.week_start = p_week_start and w.status = 'queued';
  if not found then
    return false;
  end if;
  if not private.wa_outbound_finish(private.weekly_key(p_business, p_week_start), p_wa_message_id) then
    raise exception 'weekly_finish: no outbound row to finish' using errcode = '22023';
  end if;
  return true;
end;
$$;

-- Ends a queued summary with no message: skipped as quiet, or failed with Meta's error code (which also closes
-- the pending outbound row). False when it was already closed.
create function private.weekly_close(p_business uuid, p_week_start date, p_status text, p_reason text, p_error text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((p_status = 'skipped' and p_reason = 'quiet' and p_error is null)
               or (p_status = 'failed' and p_reason is null and p_error is not null), false) then
    raise exception 'weekly_close: skipped as quiet, or failed with a code' using errcode = '22023';
  end if;
  update public.weekly_summaries as w set status = p_status, reason = p_reason, error_code = p_error
   where w.business_id = p_business and w.week_start = p_week_start and w.status = 'queued';
  if not found then
    return false;
  end if;
  if p_status = 'failed' then
    update private.outbound_messages as o
       set status = 'failed', status_rank = private.wa_status_rank('failed'), error_code = p_error, updated_at = pg_catalog.now()
     where o.idempotency_key = private.weekly_key(p_business, p_week_start) and o.wa_message_id is null;
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------- STOP and START

-- Turns the sender's own shop's Monday summary on or off. The shop comes from the sender's link, and only its
-- owner counts: not_owner otherwise, and nothing changes. One audit row when the value changes; a replay of the
-- same message changes nothing, even after a later message changed it back (invariant 8).
create function private.weekly_set(p_wa_user text, p_inbound uuid, p_on boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
  v_owner    uuid;
begin
  if p_on is null or not exists (select 1 from private.inbound_messages as i
                                  where i.id = p_inbound and i.wa_user_id = p_wa_user) then
    raise exception 'weekly_set: the sender''s own message and a value are required' using errcode = '22023';
  end if;
  select o.business_id, o.profile_id into v_business, v_owner
    from private.wa_onboarding as o
    join public.memberships as m on m.business_id = o.business_id and m.profile_id = o.profile_id and m.role = 'owner'
   where o.wa_user_id = p_wa_user and o.state in ('first_upload', 'active');
  if v_business is null then
    return 'not_owner';
  end if;
  perform 1 from public.businesses as b where b.id = v_business for update;
  if exists (select 1 from public.audit_log as a
              where a.business_id = v_business and a.action in ('weekly_summary.stopped', 'weekly_summary.started')
                and a.after ->> 'inbound_id' = p_inbound::text) then
    return 'ok';
  end if;
  update public.businesses as b set weekly_summary_enabled = p_on
   where b.id = v_business and b.weekly_summary_enabled <> p_on;
  if found then
    perform private.audit_as_user(v_business, v_owner, case when p_on then 'weekly_summary.started' else 'weekly_summary.stopped' end,
      'business', v_business::text, pg_catalog.jsonb_build_object('weekly_summary_enabled', p_on, 'inbound_id', p_inbound));
  end if;
  return 'ok';
end;
$$;

-- ---------------------------------------------------------------- Data API wrappers (invoker, service_role only)

create function public.weekly_facts(p_business uuid, p_week_start date)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.weekly_facts(p_business, p_week_start); $$;

create function public.weekly_begin(p_business uuid, p_week_start date, p_figures jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.weekly_begin(p_business, p_week_start, p_figures, pg_catalog.now()); $$;

create function public.weekly_finish(p_business uuid, p_week_start date, p_wa_message_id text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.weekly_finish(p_business, p_week_start, p_wa_message_id); $$;

create function public.weekly_close(p_business uuid, p_week_start date, p_status text, p_reason text, p_error text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.weekly_close(p_business, p_week_start, p_status, p_reason, p_error); $$;

create function public.weekly_set(p_wa_user text, p_inbound uuid, p_on boolean)
returns text language sql security invoker set search_path = ''
as $$ select private.weekly_set(p_wa_user, p_inbound, p_on); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)

revoke execute on function
  private.wa_start_recipient(uuid),
  private.weekly_gate(uuid),
  private.weekly_enqueue(timestamptz),
  private.weekly_facts(uuid, date),
  private.weekly_key(uuid, date),
  private.weekly_begin(uuid, date, jsonb, timestamptz),
  private.weekly_finish(uuid, date, text),
  private.weekly_close(uuid, date, text, text, text),
  private.weekly_set(text, uuid, boolean),
  public.weekly_facts(uuid, date),
  public.weekly_begin(uuid, date, jsonb),
  public.weekly_finish(uuid, date, text),
  public.weekly_close(uuid, date, text, text, text),
  public.weekly_set(text, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function private.weekly_key(uuid, date) to kitabo_definer;
grant execute on function
  private.weekly_facts(uuid, date),
  private.weekly_begin(uuid, date, jsonb, timestamptz),
  private.weekly_finish(uuid, date, text),
  private.weekly_close(uuid, date, text, text, text),
  private.weekly_set(text, uuid, boolean),
  public.weekly_facts(uuid, date),
  public.weekly_begin(uuid, date, jsonb),
  public.weekly_finish(uuid, date, text),
  public.weekly_close(uuid, date, text, text, text),
  public.weekly_set(text, uuid, boolean)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B23)
alter function private.wa_start_recipient(uuid) owner to kitabo_definer;
alter function private.weekly_gate(uuid) owner to kitabo_definer;
alter function private.weekly_enqueue(timestamptz) owner to kitabo_definer;
alter function private.weekly_facts(uuid, date) owner to kitabo_definer;
alter function private.weekly_key(uuid, date) owner to kitabo_definer;
alter function private.weekly_begin(uuid, date, jsonb, timestamptz) owner to kitabo_definer;
alter function private.weekly_finish(uuid, date, text) owner to kitabo_definer;
alter function private.weekly_close(uuid, date, text, text, text) owner to kitabo_definer;
alter function private.weekly_set(text, uuid, boolean) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;

-- pg_cron runs jobs as postgres; granted by the new owner, after the owner change (as in B23).
set role kitabo_definer;
grant execute on function private.weekly_enqueue(timestamptz) to postgres;
reset role;

-- ---------------------------------------------------------------- schedule
-- Mondays 08:00 Kampala (05:00 UTC), then each hour to 12:00: a missed run repairs itself.
select cron.schedule('kitabo-weekly-summary', '0 5-9 * * 1', 'select private.weekly_enqueue(now())');
