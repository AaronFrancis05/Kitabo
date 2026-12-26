-- B25 · monthly reports: the snapshot rows, their private bucket, the AI comment's rows, one read of everything a
-- report needs, and the starting balance a reconciled statement gives its wallet (ADR-0051; flows §15; domain §3, §10).
-- Invariants: 1 (RLS; the shop comes from the sender's link or a role-checked path), 3 (money as text), 5 (confirmed
-- rows only), 6, 8 (one row per inputs_hash), 9 (only these functions move a row), 10 (no digit in a comment).
-- No cron job is created here: the comment ships switched off (ADR-0051 §5).

-- ---------------------------------------------------------------- one row per shop, month and set of inputs
create table public.reports (
  id             uuid        primary key default gen_random_uuid(),
  business_id    uuid        not null references public.businesses (id) on delete cascade,
  type           text        not null check (type in ('monthly')),
  period_start   date        not null,
  period_end     date        not null,
  -- Everything the PDF, the API and the caption print: money as strings (invariant 3).
  figures        jsonb       not null check (jsonb_typeof(figures) = 'object' and octet_length(figures::text) <= 65536),
  inputs_hash    text        not null check (inputs_hash ~ '^[0-9a-f]{64}$'),
  domain_version text        not null check (char_length(domain_version) between 1 and 80),
  layout_version text        not null check (char_length(layout_version) between 1 and 40),
  status         text        not null default 'rendering' check (status in ('rendering', 'ready')),
  storage_path   text,
  created_at     timestamptz not null default now(),
  generated_at   timestamptz,
  unique (business_id, id),
  unique (business_id, type, period_start, period_end, inputs_hash),
  -- One calendar month, or the start of one that is still going.
  constraint reports_month check (extract(day from period_start) = 1 and period_end >= period_start
                                  and date_trunc('month', period_end) = date_trunc('month', period_start)),
  constraint reports_ready check ((status = 'ready') = (storage_path is not null) and (status = 'ready') = (generated_at is not null)),
  -- SEC-30: the path is built from the row, never chosen.
  constraint reports_path check (storage_path = business_id::text || '/' || id::text || '.pdf')
);
comment on table public.reports is
  'B25: snapshots of monthly reports (ADR-0051, flows §15). Written only by private.report_* functions.';

-- ---------------------------------------------------------------- one AI comment per shop and month
create table public.report_comments (
  business_id    uuid        not null references public.businesses (id) on delete cascade,
  month_start    date        not null check (extract(day from month_start) = 1),
  facts_hash     text        not null check (facts_hash ~ '^[0-9a-f]{64}$'),
  status         text        not null default 'submitting' check (status in ('submitting', 'submitted', 'ready', 'rejected', 'failed')),
  batch_id       text        check (batch_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  prompt_version text        not null check (char_length(prompt_version) between 1 and 80),
  -- 1 to 3 sentences with placeholders such as {profit}. The model writes no digit (invariant 10, ADR-0051 §3).
  sentences      jsonb       check (jsonb_typeof(sentences) = 'array' and jsonb_array_length(sentences) between 1 and 3
                                    and octet_length(sentences::text) <= 2048 and sentences::text !~ '[0-9]'),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (business_id, month_start),
  constraint report_comments_ready check ((status = 'ready') = (sentences is not null)),
  constraint report_comments_batch check (status in ('submitting', 'failed') or batch_id is not null)
);
create trigger report_comments_set_updated_at before update on public.report_comments
  for each row execute function private.set_updated_at();
comment on table public.report_comments is
  'B25: the AI comment of one shop and month (ADR-0051, flows §15). Written only by private.report_comment_* functions.';

-- Only the functions below write. service_role reads (support, tests).
revoke all on public.reports, public.report_comments from public, anon, authenticated, service_role;
grant select on public.reports, public.report_comments to authenticated, service_role;
grant select, insert, update on public.reports, public.report_comments to kitabo_definer;
alter table public.reports enable row level security;
alter table public.report_comments enable row level security;
-- Reports are for the owner and the accountant (domain.md §2).
create policy reports_select on public.reports for select to authenticated
  using (private.is_member(business_id, '{owner,accountant}'));
create policy report_comments_select on public.report_comments for select to authenticated
  using (private.is_member(business_id, '{owner,accountant}'));

-- ---------------------------------------------------------------- the files (SEC-30), as B04's `sources` bucket
insert into storage.buckets (id, name, public)
values ('reports', 'reports', false)
on conflict (id) do update set public = false;
create policy reports_bucket_select on storage.objects for select to authenticated
  using (
    bucket_id = 'reports'
    -- CASE, not AND: the cast must never run on a name that isn't a uuid folder.
    and private.is_member(
          case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               then ((storage.foldername(name))[1])::uuid
          end,
          '{owner,accountant}')
  );

-- report_facts looks up each row's proof; only what it reads (SEC-29).
grant select (business_id, transaction_id, source_id, created_at) on public.transaction_sources to kitabo_definer;

-- ---------------------------------------------------------------- everything one report needs, in one read
-- Null for an unknown shop. Money is text (V37); signed where a wallet's balance is meant.
--   period, before   private.period_facts of the month asked for and of the whole month before it
--   earliest         the date of the shop's first confirmed row
--   categories       code → the shop's own name for it
--   wallets          per live wallet, or one with rows in the period: its starting balance, the net of its counted
--                    rows (confirmed and waiting) before and inside the period, its sums, and whether Kitabo's
--                    balance equals the last one printed on a statement up to the end of the period (true when
--                    nothing is printed since the start)
--   proof            confirmed sales, net of refunds, by their best proof: a statement that balances, a receipt,
--                    or what someone at the shop sent or answered
--   comment          the month's AI comment, when it is ready
create function private.report_facts(p_business uuid, p_start date, p_end date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_start is null or p_end is null or extract(day from p_start) <> 1 or p_end < p_start
     or pg_catalog.date_trunc('month', p_end::timestamp) <> pg_catalog.date_trunc('month', p_start::timestamp) then
    raise exception 'report_facts: the dates of one month, from its 1st, are required' using errcode = '22023';
  end if;
  return (
    with counted as materialized (
      select t.id, t.account_id, t.kind, t.direction, t.status, t.business_date, t.occurred_at, t.balance_after_minor,
             t.amount_minor, case t.direction when 'in' then t.amount_minor else -t.amount_minor end as signed,
             t.confidence_signals #>> '{dedupe,time_trusted}' is distinct from 'false' as time_trusted
        from public.transactions as t
       where t.business_id = p_business and t.status in ('confirmed', 'needs_review') and t.business_date <= p_end
    ),
    -- Which source each row was read from first: the reader's signals on the row are about that one.
    cited as materialized (
      select ts.transaction_id, ts.source_id, s.kind,
             ts.created_at = pg_catalog.min(ts.created_at) over (partition by ts.transaction_id) as first
        from public.transaction_sources as ts
        join public.sources as s on s.business_id = ts.business_id and s.id = ts.source_id
       where ts.business_id = p_business
    ),
    -- A statement balances as a whole or not at all (invariant 7), so one row read from it tells.
    balanced as (
      select distinct c.source_id
        from cited as c
        join public.transactions as t on t.business_id = p_business and t.id = c.transaction_id
       where c.first and c.kind in ('momo_statement', 'airtel_statement', 'bank_statement')
         and t.confidence_signals -> 'signals' @> '["balance_reconciled"]'
    ),
    sales as (
      select r.signed,
             exists (select 1 from cited as c join balanced as b on b.source_id = c.source_id where c.transaction_id = r.id) as statement,
             exists (select 1 from cited as c where c.transaction_id = r.id and c.kind = 'receipt_image') as receipt
        from counted as r
       where r.kind = 'sale' and r.status = 'confirmed' and r.business_date >= p_start
    ),
    wallets as (
      select a.id, a.kind, a.provider, a.created_at, a.opening_balance_date as start_date, a.opening_balance_minor as start_balance
        from public.accounts as a
       where a.business_id = p_business
         and (a.archived_at is null
              or exists (select 1 from counted as r where r.account_id = a.id and r.business_date >= p_start))
    )
    select pg_catalog.jsonb_build_object(
      'shop', b.name,
      'period', private.period_facts(b.id, p_start, p_end),
      'before', private.period_facts(b.id, (p_start - interval '1 month')::date, p_start - 1),
      'earliest', (select pg_catalog.min(r.business_date) from counted as r where r.status = 'confirmed'),
      'categories', (select coalesce(pg_catalog.jsonb_object_agg(c.code, c.name_en), '{}'::jsonb)
                       from public.categories as c where c.business_id = b.id),
      'wallets', (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                 'id', w.id, 'kind', w.kind, 'provider', w.provider,
                 'start', case when w.start_date is not null then pg_catalog.jsonb_build_object(
                   'date', w.start_date, 'balance', w.start_balance::text,
                   'before', (select coalesce(pg_catalog.sum(r.signed), 0)::text from counted as r
                               where r.account_id = w.id and r.business_date >= w.start_date and r.business_date < p_start),
                   'inside', (select coalesce(pg_catalog.sum(r.signed), 0)::text from counted as r
                               where r.account_id = w.id and r.business_date >= w.start_date and r.business_date >= p_start)) end,
                 'agrees', w.start_date is null or l.at is null or exists (
                   select 1 from counted as r
                    where r.account_id = w.id and r.occurred_at = l.at and r.balance_after_minor is not null
                      -- Lines can share a minute, and a forwarded SMS has no exact time: the balance may match
                      -- after the last printed line, or at the end of its day.
                      and r.balance_after_minor in (
                        w.start_balance + (select coalesce(pg_catalog.sum(q.signed), 0) from counted as q
                                            where q.account_id = w.id and q.business_date >= w.start_date and q.occurred_at <= l.at),
                        w.start_balance + (select coalesce(pg_catalog.sum(q.signed), 0) from counted as q
                                            where q.account_id = w.id and q.business_date >= w.start_date and q.business_date <= r.business_date))),
                 'sums', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                                   'kind', s.kind, 'direction', s.direction, 'waiting', s.waiting, 'total', s.total)
                                   order by s.kind, s.direction, s.waiting), '[]'::jsonb)
                            from (select r.kind, r.direction, r.status = 'needs_review' as waiting, pg_catalog.sum(r.amount_minor)::text as total
                                    from counted as r where r.account_id = w.id and r.business_date >= p_start
                                   group by r.kind, r.direction, r.status) as s))
                 order by w.kind = 'cash', w.kind = 'bank', w.provider, w.created_at, w.id), '[]'::jsonb)
          from wallets as w
          cross join lateral (
            select pg_catalog.max(r.occurred_at) as at from counted as r
             where r.account_id = w.id and r.balance_after_minor is not null and r.time_trusted and r.business_date >= w.start_date
               and exists (select 1 from cited as c where c.transaction_id = r.id
                              and c.kind in ('momo_statement', 'airtel_statement', 'bank_statement'))) as l),
      'proof', (select pg_catalog.jsonb_build_object(
                  'statements', coalesce(pg_catalog.sum(s.signed) filter (where s.statement), 0)::text,
                  'receipts',   coalesce(pg_catalog.sum(s.signed) filter (where s.receipt and not s.statement), 0)::text,
                  'messages',   coalesce(pg_catalog.sum(s.signed) filter (where not s.receipt and not s.statement), 0)::text)
                  from sales as s),
      'comment', (select pg_catalog.jsonb_build_object('facts_hash', c.facts_hash, 'sentences', c.sentences)
                    from public.report_comments as c
                   where c.business_id = b.id and c.month_start = p_start and c.status = 'ready'))
      from public.businesses as b
     where b.id = p_business);
end;
$$;

-- ---------------------------------------------------------------- the report's row (flows §15)
create function private.report_row(p_row public.reports)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('id', p_row.id, 'status', p_row.status, 'figures', p_row.figures, 'storage_path', p_row.storage_path,
                                       'created_at', p_row.created_at, 'generated_at', p_row.generated_at);
$$;

-- The row for these inputs: made now, or the one that exists. Two callers at once get the same one (invariant 8).
create function private.report_begin(p_business uuid, p_type text, p_start date, p_end date, p_hash text, p_figures jsonb,
                                     p_domain_version text, p_layout_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.reports;
begin
  insert into public.reports (business_id, type, period_start, period_end, inputs_hash, figures, domain_version, layout_version)
  values (p_business, p_type, p_start, p_end, p_hash, p_figures, p_domain_version, p_layout_version)
  on conflict (business_id, type, period_start, period_end, inputs_hash) do nothing;
  select * into strict v_row from public.reports as r
   where r.business_id = p_business and r.type = p_type and r.period_start = p_start and r.period_end = p_end and r.inputs_hash = p_hash;
  return private.report_row(v_row);
end;
$$;

-- The PDF is stored: rendering → ready. A second call changes nothing and returns the same row.
create function private.report_ready(p_business uuid, p_report uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.reports;
begin
  update public.reports as r
     set status = 'ready', storage_path = r.business_id::text || '/' || r.id::text || '.pdf', generated_at = pg_catalog.now()
   where r.business_id = p_business and r.id = p_report and r.status = 'rendering';
  select * into v_row from public.reports as r where r.business_id = p_business and r.id = p_report;
  if v_row.id is null then
    raise exception 'report_ready: no such report in this business' using errcode = 'P0002';
  end if;
  return private.report_row(v_row);
end;
$$;

-- ---------------------------------------------------------------- who asked on WhatsApp (SEC-20, SEC-26)
-- The sender's own shop, when they own it. The message must be the sender's. No figure comes back.
create function private.report_sender(p_wa_user text, p_inbound uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  if not exists (select 1 from private.inbound_messages as i where i.id = p_inbound and i.wa_user_id = p_wa_user) then
    raise exception 'report_sender: the sender''s own message is required' using errcode = '22023';
  end if;
  select o.business_id into v_business
    from private.wa_onboarding as o
    join public.memberships as m on m.business_id = o.business_id and m.profile_id = o.profile_id and m.role = 'owner'
   where o.wa_user_id = p_wa_user and o.state in ('first_upload', 'active');
  if v_business is null then
    return pg_catalog.jsonb_build_object('result', 'not_owner');
  end if;
  return pg_catalog.jsonb_build_object('result', 'ok', 'business_id', v_business);
end;
$$;

-- ---------------------------------------------------------------- the comment's row (flows §15)
-- Claims the month, or says where its comment is. `submitting` on a retry: no batch id was saved, so submit again.
create function private.report_comment_begin(p_business uuid, p_month date, p_hash text, p_prompt_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.report_comments (business_id, month_start, facts_hash, prompt_version)
  values (p_business, p_month, p_hash, p_prompt_version)
  on conflict (business_id, month_start) do nothing;
  return (select pg_catalog.jsonb_build_object('status', c.status, 'batch_id', c.batch_id, 'facts_hash', c.facts_hash)
            from public.report_comments as c where c.business_id = p_business and c.month_start = p_month);
end;
$$;

-- submitting → submitted. False when another run saved its batch first.
create function private.report_comment_submitted(p_business uuid, p_month date, p_batch text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_batch is null then
    raise exception 'report_comment_submitted: a batch id is required' using errcode = '22023';
  end if;
  update public.report_comments as c set status = 'submitted', batch_id = p_batch
   where c.business_id = p_business and c.month_start = p_month and c.status = 'submitting';
  return found;
end;
$$;

-- submitted → ready, rejected or failed; submitting → failed. False when it was already closed.
create function private.report_comment_finish(p_business uuid, p_month date, p_status text, p_sentences jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(p_status in ('ready', 'rejected', 'failed') and (p_status = 'ready') = (p_sentences is not null), false) then
    raise exception 'report_comment_finish: ready with sentences, or rejected or failed without' using errcode = '22023';
  end if;
  update public.report_comments as c set status = p_status, sentences = p_sentences
   where c.business_id = p_business and c.month_start = p_month
     and (c.status = 'submitted' or (c.status = 'submitting' and p_status = 'failed'));
  return found;
end;
$$;

-- ---------------------------------------------------------------- Data API wrappers (invoker, service_role only)
create function public.report_facts(p_business uuid, p_start date, p_end date)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.report_facts(p_business, p_start, p_end); $$;

create function public.report_begin(p_business uuid, p_type text, p_start date, p_end date, p_hash text, p_figures jsonb,
                                    p_domain_version text, p_layout_version text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.report_begin(p_business, p_type, p_start, p_end, p_hash, p_figures, p_domain_version, p_layout_version); $$;

create function public.report_ready(p_business uuid, p_report uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.report_ready(p_business, p_report); $$;

create function public.report_sender(p_wa_user text, p_inbound uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.report_sender(p_wa_user, p_inbound); $$;

create function public.report_comment_begin(p_business uuid, p_month date, p_hash text, p_prompt_version text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.report_comment_begin(p_business, p_month, p_hash, p_prompt_version); $$;

create function public.report_comment_submitted(p_business uuid, p_month date, p_batch text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.report_comment_submitted(p_business, p_month, p_batch); $$;

create function public.report_comment_finish(p_business uuid, p_month date, p_status text, p_sentences jsonb)
returns boolean language sql security invoker set search_path = ''
as $$ select private.report_comment_finish(p_business, p_month, p_status, p_sentences); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)
revoke execute on function private.report_row(public.reports) from public, anon, authenticated, service_role;
grant execute on function private.report_row(public.reports) to kitabo_definer;
revoke execute on function
  private.report_facts(uuid, date, date),
  public.report_facts(uuid, date, date),
  private.report_begin(uuid, text, date, date, text, jsonb, text, text),
  public.report_begin(uuid, text, date, date, text, jsonb, text, text),
  private.report_ready(uuid, uuid),
  public.report_ready(uuid, uuid),
  private.report_sender(text, uuid),
  public.report_sender(text, uuid),
  private.report_comment_begin(uuid, date, text, text),
  public.report_comment_begin(uuid, date, text, text),
  private.report_comment_submitted(uuid, date, text),
  public.report_comment_submitted(uuid, date, text),
  private.report_comment_finish(uuid, date, text, jsonb),
  public.report_comment_finish(uuid, date, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function
  private.report_facts(uuid, date, date),
  public.report_facts(uuid, date, date),
  private.report_begin(uuid, text, date, date, text, jsonb, text, text),
  public.report_begin(uuid, text, date, date, text, jsonb, text, text),
  private.report_ready(uuid, uuid),
  public.report_ready(uuid, uuid),
  private.report_sender(text, uuid),
  public.report_sender(text, uuid),
  private.report_comment_begin(uuid, date, text, text),
  public.report_comment_begin(uuid, date, text, text),
  private.report_comment_submitted(uuid, date, text),
  public.report_comment_submitted(uuid, date, text),
  private.report_comment_finish(uuid, date, text, jsonb),
  public.report_comment_finish(uuid, date, text, jsonb)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B31)
alter function private.report_row(public.reports) owner to kitabo_definer;
alter function private.report_facts(uuid, date, date) owner to kitabo_definer;
alter function private.report_begin(uuid, text, date, date, text, jsonb, text, text) owner to kitabo_definer;
alter function private.report_ready(uuid, uuid) owner to kitabo_definer;
alter function private.report_sender(text, uuid) owner to kitabo_definer;
alter function private.report_comment_begin(uuid, date, text, text) owner to kitabo_definer;
alter function private.report_comment_submitted(uuid, date, text) owner to kitabo_definer;
alter function private.report_comment_finish(uuid, date, text, jsonb) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;

-- ---------------------------------------------------------------- a statement's starting balance (domain.md §3, B25 D9)
-- As B21's version (20261219100002), plus one op: {op: "opening", account_id, balance_minor, date}. It sets the
-- wallet's starting balance only if none is set or the new date is earlier, so a resend changes nothing.
create or replace function private.books_write_batch(p_business uuid, p_source uuid, p_ops jsonb, p_retention date)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status   public.source_status;
  v_refs     jsonb := '{}';
  v_op       jsonb;
  v_t        jsonb;
  v_c        jsonb;
  v_id       uuid;
  v_group    uuid;
  v_cp       uuid;
  v_key      text;
  v_name     text;
  v_mask     text;
  v_inserted integer := 0;
  v_attached integer := 0;
  v_cps      integer := 0;
begin
  if p_business is null or p_source is null or p_ops is null or p_retention is null then
    raise exception 'books_write_batch: arguments are required' using errcode = '22004';
  end if;
  if pg_catalog.jsonb_typeof(p_ops) <> 'array' or pg_catalog.jsonb_array_length(p_ops) > 5000 then
    raise exception 'books_write_batch: ops must be an array of at most 5000' using errcode = '22023';
  end if;

  select s.status into v_status from public.sources as s
   where s.business_id = p_business and s.id = p_source for update;
  if v_status is null then
    raise exception 'books_write_batch: source not found in this business' using errcode = 'P0002';
  end if;
  if v_status = 'extracted' then
    return pg_catalog.jsonb_build_object('already', true, 'inserted', 0, 'attached', 0, 'counterparties', 0,
                                         'refs', '{}'::jsonb);
  end if;
  if v_status <> 'extracting' then
    raise exception 'books_write_batch: source is %, not extracting', v_status using errcode = '22023';
  end if;

  for v_op in select e from pg_catalog.jsonb_array_elements(p_ops) as e loop
    case v_op ->> 'op'
    when 'insert' then
      v_t := v_op -> 'txn';
      if v_op ->> 'ref' is null or v_refs ? (v_op ->> 'ref') then
        raise exception 'books_write_batch: insert needs a new ref' using errcode = '22023';
      end if;
      if pg_catalog.jsonb_typeof(v_t -> 'amount_minor') <> 'string'
         or (v_t ? 'balance_after_minor' and pg_catalog.jsonb_typeof(v_t -> 'balance_after_minor') not in ('string', 'null')) then
        raise exception 'books_write_batch: money crosses JSON as strings (invariant 3)' using errcode = '22023';
      end if;
      v_group := null;
      if v_t ->> 'transfer_group' is not null then
        if not (v_refs ? (v_t ->> 'transfer_group')) then
          v_refs := v_refs || pg_catalog.jsonb_build_object(v_t ->> 'transfer_group', gen_random_uuid());
        end if;
        v_group := (v_refs ->> (v_t ->> 'transfer_group'))::uuid;
      end if;

      -- The counterparty (D6): upserted by its key, never trusted to name another business's row.
      v_cp := (v_t ->> 'counterparty_id')::uuid;
      v_c := v_t -> 'counterparty';
      if v_c is not null and pg_catalog.jsonb_typeof(v_c) <> 'null' then
        if v_cp is not null then
          raise exception 'books_write_batch: counterparty and counterparty_id are exclusive' using errcode = '22023';
        end if;
        v_key := v_c ->> 'key';
        if v_key is null or v_key !~ '^[0-9a-f]{64}$' then
          raise exception 'books_write_batch: a counterparty key is 64 hex characters' using errcode = '22023';
        end if;
        v_mask := v_c ->> 'phone_masked';
        v_name := pg_catalog.left(pg_catalog.btrim(coalesce(v_c ->> 'display_name', '')), 80);
        if v_name = '' then
          v_name := v_mask;
        end if;
        if v_name is null or v_name = '' then
          raise exception 'books_write_batch: a counterparty needs a name or a masked phone' using errcode = '22023';
        end if;
        if v_c ->> 'by' = 'phone' then
          if v_mask is null then
            raise exception 'books_write_batch: a phone counterparty carries its mask' using errcode = '22023';
          end if;
          insert into public.counterparties (business_id, display_name, phone_hash, phone_masked)
          values (p_business, v_name, v_key, v_mask)
          on conflict (business_id, phone_hash) where phone_hash is not null do nothing
          returning id into v_cp;
          if v_cp is null then
            select c.id into v_cp from public.counterparties as c
             where c.business_id = p_business and c.phone_hash = v_key;
          else
            v_cps := v_cps + 1;
          end if;
        elsif v_c ->> 'by' = 'name' then
          if v_mask is not null then
            raise exception 'books_write_batch: a name counterparty has no phone' using errcode = '22023';
          end if;
          insert into public.counterparties (business_id, display_name, name_key)
          values (p_business, v_name, v_key)
          on conflict (business_id, name_key) where name_key is not null do nothing
          returning id into v_cp;
          if v_cp is null then
            select c.id into v_cp from public.counterparties as c
             where c.business_id = p_business and c.name_key = v_key;
          else
            v_cps := v_cps + 1;
          end if;
        else
          raise exception 'books_write_batch: counterparty.by is phone or name' using errcode = '22023';
        end if;
      end if;

      insert into public.transactions (
        business_id, account_id, kind, direction, amount_minor, currency, occurred_at, description,
        external_ref, ref_leg, line_fingerprint, balance_after_minor, transfer_group_id, category_id,
        counterparty_id, confidence_bp, confidence_signals, status, extractor_version, prompt_version)
      values (
        p_business, (v_t ->> 'account_id')::uuid, (v_t ->> 'kind')::public.txn_kind,
        (v_t ->> 'direction')::public.txn_direction, (v_t ->> 'amount_minor')::bigint, v_t ->> 'currency',
        (v_t ->> 'occurred_at')::timestamptz, v_t ->> 'description', v_t ->> 'external_ref',
        coalesce(v_t ->> 'ref_leg', 'main')::public.txn_ref_leg, v_t ->> 'line_fingerprint',
        (v_t ->> 'balance_after_minor')::bigint, v_group, (v_t ->> 'category_id')::uuid,
        v_cp, (v_t ->> 'confidence_bp')::smallint,
        coalesce(v_t -> 'confidence_signals', '{}'::jsonb), (v_t ->> 'status')::public.txn_status,
        v_t ->> 'extractor_version', v_t ->> 'prompt_version')
      returning id into v_id;
      insert into public.transaction_sources (business_id, transaction_id, source_id, locator, excerpt)
      values (p_business, v_id, p_source, v_op -> 'locator', v_op ->> 'excerpt');
      v_refs := v_refs || pg_catalog.jsonb_build_object(v_op ->> 'ref', v_id);
      v_inserted := v_inserted + 1;
    when 'attach' then
      insert into public.transaction_sources (business_id, transaction_id, source_id, locator, excerpt)
      values (p_business, private.books_ref(v_refs, v_op ->> 'to'), p_source, v_op -> 'locator', v_op ->> 'excerpt')
      on conflict (transaction_id, source_id) do nothing;
      v_attached := v_attached + 1;
    when 'merge' then
      perform private.merge_transaction(p_business, private.books_ref(v_refs, v_op ->> 'from'),
                                        private.books_ref(v_refs, v_op ->> 'into'));
    when 'link' then
      perform private.link_transfer(p_business, private.books_ref(v_refs, v_op ->> 'out'),
                                    private.books_ref(v_refs, v_op ->> 'in'));
    when 'opening' then
      if pg_catalog.jsonb_typeof(v_op -> 'balance_minor') is distinct from 'string' or v_op ->> 'date' is null then
        raise exception 'books_write_batch: opening needs a date and its balance as a string' using errcode = '22023';
      end if;
      if not exists (select 1 from public.accounts as a
                      where a.business_id = p_business and a.id = (v_op ->> 'account_id')::uuid and a.kind <> 'cash') then
        raise exception 'books_write_batch: opening needs a wallet of this business' using errcode = '22023';
      end if;
      update public.accounts as a
         set opening_balance_minor = (v_op ->> 'balance_minor')::bigint, opening_balance_date = (v_op ->> 'date')::date
       where a.business_id = p_business and a.id = (v_op ->> 'account_id')::uuid
         and (a.opening_balance_date is null or a.opening_balance_date > (v_op ->> 'date')::date);
    else
      raise exception 'books_write_batch: unknown op %', coalesce(v_op ->> 'op', '(null)') using errcode = '22023';
    end case;
  end loop;

  update public.sources as s
     set status = 'extracted', parsed_at = pg_catalog.now(), retention_delete_after = p_retention
   where s.id = p_source;
  perform private.wa_source_finish(p_business, p_source, null, false);
  return pg_catalog.jsonb_build_object('already', false, 'inserted', v_inserted, 'attached', v_attached,
                                       'counterparties', v_cps, 'refs', v_refs);
end;
$$;
