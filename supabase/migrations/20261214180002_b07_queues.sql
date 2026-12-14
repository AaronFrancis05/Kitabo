-- B07 · queues, job functions and the dead-letter table (ADR-0003, ADR-0015, flows §11).
-- Plan: plans/B07-job-system.md (D3–D10). Facts: V23, V55, V57, V66.
-- Queue access goes only through the private.job_* SECURITY DEFINER functions below (ADR-0003 §3).
-- The API reaches them through SECURITY INVOKER wrappers in `public`, granted to service_role only.
-- A job message is {"type": "<job type>", "payload": {…ids only…}} (D5): no bodies, no phones.

select pgmq.create('ingest');
select pgmq.create('extract');
select pgmq.create('notify');
select pgmq.create('payments');
select pgmq.create('scheduled');

-- pgmq's own functions run as the caller (V66), so the definer needs rights on the queue tables.
-- No API role gets anything on the pgmq schema.
revoke all on schema pgmq from public, anon, authenticated, service_role;
grant usage on schema pgmq to kitabo_definer;
grant select, insert, update, delete on all tables in schema pgmq to kitabo_definer;
grant usage, select, update on all sequences in schema pgmq to kitabo_definer;
grant execute on function
  pgmq.send(text, jsonb, integer),
  pgmq.read(text, integer, integer, jsonb),
  pgmq.set_vt(text, bigint, integer),
  pgmq.archive(text, bigint),
  pgmq.delete(text, bigint)
  to kitabo_definer;

-- The queues Kitabo uses. Anything else is refused before pgmq builds a table name from it.
create function private.job_queue_ok(p_queue text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_queue in ('ingest', 'extract', 'notify', 'payments', 'scheduled');
$$;

-- Dead letters (D7). Infra table: no tenant policy, deny-all RLS (ADR-0015). business_id is
-- copied from the job payload, which only trusted SQL wrote (invariant 1, SEC-26). It has no
-- foreign key: a job can outlive its business (B29 purges these rows by business_id).
create table private.job_failures (
  id           uuid        primary key default gen_random_uuid(),
  queue        text        not null check (private.job_queue_ok(queue)),
  msg_id       bigint      not null,
  job_type     text        not null check (job_type ~ '^[a-z][a-z0-9_.]{0,63}$'),
  business_id  uuid,
  read_ct      integer     not null check (read_ct >= 0),
  error_code   text        not null check (error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  error_detail text        check (char_length(error_detail) <= 500),
  payload      jsonb       not null check (jsonb_typeof(payload) = 'object'),
  failed_at    timestamptz not null default now(),
  retried_at   timestamptz,
  -- Recording the same dead letter twice is a no-op (invariant 8).
  constraint job_failures_queue_msg_key unique (queue, msg_id)
);
create index job_failures_business_id_idx on private.job_failures (business_id);
comment on table private.job_failures is
  'Dead-lettered jobs (flows §11). Infra table: deny-all RLS, reached only through private.job_* (ADR-0015).';

alter table private.job_failures enable row level security;
revoke all on table private.job_failures from public, anon, authenticated, service_role;
grant select, insert, update on table private.job_failures to kitabo_definer;

-- Puts one job on a queue. Runs in the caller's transaction, so a rollback leaves no message (D4).
create function private.job_enqueue(p_queue text, p_type text, p_payload jsonb, p_delay_s integer default 0)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not private.job_queue_ok(p_queue) then
    raise exception 'job_enqueue: unknown queue' using errcode = '22023';
  end if;
  if p_type is null or p_type !~ '^[a-z][a-z0-9_.]{0,63}$' then
    raise exception 'job_enqueue: bad job type' using errcode = '22023';
  end if;
  if p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object' or pg_catalog.octet_length(p_payload::text) > 4096 then
    raise exception 'job_enqueue: payload must be a JSON object of at most 4 KiB' using errcode = '22023';
  end if;
  -- Up to 2 days: covers a spend-cap deferral to the next Kampala midnight (ADR-0013 §3).
  if p_delay_s is null or p_delay_s < 0 or p_delay_s > 172800 then
    raise exception 'job_enqueue: delay_s must be 0..172800' using errcode = '22023';
  end if;
  select s into v_id
    from pgmq.send(p_queue, pg_catalog.jsonb_build_object('type', p_type, 'payload', p_payload), p_delay_s) as s;
  return v_id;
end;
$$;

-- Reads up to p_qty visible jobs and hides them for p_vt seconds. read_ct counts this read too.
create function private.job_read(p_queue text, p_vt integer, p_qty integer)
returns table (msg_id bigint, read_ct integer, enqueued_at timestamptz, job_type text, payload jsonb)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.job_queue_ok(p_queue) then
    raise exception 'job_read: unknown queue' using errcode = '22023';
  end if;
  if p_vt is null or p_vt < 1 or p_vt > 900 or p_qty is null or p_qty < 1 or p_qty > 50 then
    raise exception 'job_read: vt must be 1..900 and qty 1..50' using errcode = '22023';
  end if;
  return query
    select r.msg_id, r.read_ct, r.enqueued_at, r.message ->> 'type', r.message -> 'payload'
      from pgmq.read(p_queue, p_vt, p_qty) as r;
end;
$$;

-- Done: removes the job (flows §11 running → done).
create function private.job_ack(p_queue text, p_msg_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.job_queue_ok(p_queue) then
    raise exception 'job_ack: unknown queue' using errcode = '22023';
  end if;
  return pgmq.delete(p_queue, p_msg_id);
end;
$$;

-- Failed but retryable: visible again after p_delay_s (flows §11 running → queued, ADR-0003 §7).
create function private.job_retry_later(p_queue text, p_msg_id bigint, p_delay_s integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.job_queue_ok(p_queue) then
    raise exception 'job_retry_later: unknown queue' using errcode = '22023';
  end if;
  if p_delay_s is null or p_delay_s < 0 or p_delay_s > 3600 then
    raise exception 'job_retry_later: delay_s must be 0..3600' using errcode = '22023';
  end if;
  return exists (select 1 from pgmq.set_vt(p_queue, p_msg_id, p_delay_s));
end;
$$;

-- Fetches one live message's columns. pgmq names each queue's table q_<queue>.
create function private.job_peek(p_queue text, p_msg_id bigint)
returns table (read_ct integer, message jsonb)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.job_queue_ok(p_queue) then
    raise exception 'job_peek: unknown queue' using errcode = '22023';
  end if;
  return query execute pg_catalog.format(
    'select q.read_ct, q.message from pgmq.%I as q where q.msg_id = $1 for update', 'q_' || p_queue)
    using p_msg_id;
end;
$$;

-- Dead: archive the message, record why, and queue one admin alert (D7, flows §11 running → dead).
-- Idempotent: a second call finds the message gone and returns the first call's failure id.
create function private.job_dead_letter(p_queue text, p_msg_id bigint, p_error_code text, p_error_detail text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_read_ct integer;
  v_message jsonb;
  v_type    text;
  v_payload jsonb;
  v_biz     uuid;
  v_id      uuid;
begin
  if p_error_code is null or p_error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'job_dead_letter: bad error code' using errcode = '22023';
  end if;
  select p.read_ct, p.message into v_read_ct, v_message from private.job_peek(p_queue, p_msg_id) as p;
  if v_message is null then
    select f.id into v_id from private.job_failures as f where f.queue = p_queue and f.msg_id = p_msg_id;
    return v_id;
  end if;

  v_type := coalesce(v_message ->> 'type', 'unknown');
  if v_type !~ '^[a-z][a-z0-9_.]{0,63}$' then v_type := 'unknown'; end if;
  v_payload := case when pg_catalog.jsonb_typeof(v_message -> 'payload') = 'object'
                    then v_message -> 'payload' else '{}'::jsonb end;
  if (v_payload ->> 'business_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_biz := (v_payload ->> 'business_id')::uuid;
  end if;

  insert into private.job_failures (queue, msg_id, job_type, business_id, read_ct, error_code, error_detail, payload)
  values (p_queue, p_msg_id, v_type, v_biz, v_read_ct, p_error_code, left(p_error_detail, 500), v_payload)
  on conflict (queue, msg_id) do nothing
  returning id into v_id;

  if v_id is null then
    select f.id into v_id from private.job_failures as f where f.queue = p_queue and f.msg_id = p_msg_id;
  elsif v_type <> 'admin_alert' then
    -- An alert about a dead alert would loop, so a dead admin_alert raises none.
    perform private.job_enqueue('notify', 'admin_alert', pg_catalog.jsonb_build_object('failure_id', v_id), 0);
  end if;

  perform pgmq.archive(p_queue, p_msg_id);
  return v_id;
end;
$$;

-- Must wait (spend cap, ADR-0013 §3): re-send the same job with a delay and delete the original,
-- in one transaction. The new message starts at read_ct 0, so waiting never counts as failing (D10).
create function private.job_defer(p_queue text, p_msg_id bigint, p_delay_s integer)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message jsonb;
  v_new     bigint;
begin
  if p_delay_s is null or p_delay_s < 1 or p_delay_s > 172800 then
    raise exception 'job_defer: delay_s must be 1..172800' using errcode = '22023';
  end if;
  select p.message into v_message from private.job_peek(p_queue, p_msg_id) as p;
  if v_message is null then
    return null;
  end if;
  select s into v_new from pgmq.send(p_queue, v_message, p_delay_s) as s;
  perform pgmq.delete(p_queue, p_msg_id);
  return v_new;
end;
$$;

-- Admin retry of a dead job (flows §11 dead → queued; B28 calls it). A second call is a no-op.
create function private.job_retry_dead(p_failure_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_f   private.job_failures;
  v_new bigint;
begin
  select * into v_f from private.job_failures as f where f.id = p_failure_id for update;
  if v_f.id is null or v_f.retried_at is not null then
    return null;
  end if;
  v_new := private.job_enqueue(v_f.queue, v_f.job_type, v_f.payload, 0);
  update private.job_failures set retried_at = pg_catalog.now() where id = p_failure_id;
  return v_new;
end;
$$;

-- Data API wrappers: invoker rights, service_role only (the drain's system client).
create function public.job_enqueue(p_queue text, p_type text, p_payload jsonb, p_delay_s integer default 0)
returns bigint language sql security invoker set search_path = ''
as $$ select private.job_enqueue(p_queue, p_type, p_payload, p_delay_s); $$;

create function public.job_read(p_queue text, p_vt integer, p_qty integer)
returns table (msg_id bigint, read_ct integer, enqueued_at timestamptz, job_type text, payload jsonb)
language sql security invoker set search_path = ''
as $$ select r.msg_id, r.read_ct, r.enqueued_at, r.job_type, r.payload from private.job_read(p_queue, p_vt, p_qty) as r; $$;

create function public.job_ack(p_queue text, p_msg_id bigint)
returns boolean language sql security invoker set search_path = ''
as $$ select private.job_ack(p_queue, p_msg_id); $$;

create function public.job_retry_later(p_queue text, p_msg_id bigint, p_delay_s integer)
returns boolean language sql security invoker set search_path = ''
as $$ select private.job_retry_later(p_queue, p_msg_id, p_delay_s); $$;

create function public.job_dead_letter(p_queue text, p_msg_id bigint, p_error_code text, p_error_detail text)
returns uuid language sql security invoker set search_path = ''
as $$ select private.job_dead_letter(p_queue, p_msg_id, p_error_code, p_error_detail); $$;

create function public.job_defer(p_queue text, p_msg_id bigint, p_delay_s integer)
returns bigint language sql security invoker set search_path = ''
as $$ select private.job_defer(p_queue, p_msg_id, p_delay_s); $$;

create function public.job_retry_dead(p_failure_id uuid)
returns bigint language sql security invoker set search_path = ''
as $$ select private.job_retry_dead(p_failure_id); $$;

-- Grants before the owner change (V57). Only service_role runs jobs; job_peek and job_queue_ok
-- are internal helpers that only the definer calls.
revoke execute on function
  private.job_queue_ok(text),
  private.job_peek(text, bigint),
  private.job_enqueue(text, text, jsonb, integer),
  private.job_read(text, integer, integer),
  private.job_ack(text, bigint),
  private.job_retry_later(text, bigint, integer),
  private.job_dead_letter(text, bigint, text, text),
  private.job_defer(text, bigint, integer),
  private.job_retry_dead(uuid),
  public.job_enqueue(text, text, jsonb, integer),
  public.job_read(text, integer, integer),
  public.job_ack(text, bigint),
  public.job_retry_later(text, bigint, integer),
  public.job_dead_letter(text, bigint, text, text),
  public.job_defer(text, bigint, integer),
  public.job_retry_dead(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.job_queue_ok(text), private.job_peek(text, bigint) to kitabo_definer;
grant execute on function
  private.job_enqueue(text, text, jsonb, integer),
  private.job_read(text, integer, integer),
  private.job_ack(text, bigint),
  private.job_retry_later(text, bigint, integer),
  private.job_dead_letter(text, bigint, text, text),
  private.job_defer(text, bigint, integer),
  private.job_retry_dead(uuid),
  public.job_enqueue(text, text, jsonb, integer),
  public.job_read(text, integer, integer),
  public.job_ack(text, bigint),
  public.job_retry_later(text, bigint, integer),
  public.job_dead_letter(text, bigint, text, text),
  public.job_defer(text, bigint, integer),
  public.job_retry_dead(uuid)
  to service_role;
grant execute on function private.job_enqueue(text, text, jsonb, integer) to kitabo_definer;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03, B04, B06)
alter function private.job_queue_ok(text) owner to kitabo_definer;
alter function private.job_peek(text, bigint) owner to kitabo_definer;
alter function private.job_enqueue(text, text, jsonb, integer) owner to kitabo_definer;
alter function private.job_read(text, integer, integer) owner to kitabo_definer;
alter function private.job_ack(text, bigint) owner to kitabo_definer;
alter function private.job_retry_later(text, bigint, integer) owner to kitabo_definer;
alter function private.job_dead_letter(text, bigint, text, text) owner to kitabo_definer;
alter function private.job_defer(text, bigint, integer) owner to kitabo_definer;
alter function private.job_retry_dead(uuid) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
