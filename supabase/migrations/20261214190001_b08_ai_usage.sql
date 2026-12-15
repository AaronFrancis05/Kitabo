-- B08 · ai_usage: one row per model attempt, the cost log behind the spend caps (ADR-0009 §7,
-- ADR-0013, SEC-05, invariant 15). Plan: plans/B08-ai-client.md (D1, D2). Extends domain.md §15.
-- Tenant table (business_id NOT NULL, RLS on) with NO policy for any user role: owners don't
-- read cost rows; B28 reads them through the system path. Writes go only through
-- private.ai_usage_record. Append-only: no role may update or delete (pattern of audit_log,
-- invariant 13), but rows still cascade with their business so B29 can delete a shop's data.

create table public.ai_usage (
  id                           uuid        primary key default gen_random_uuid(),
  business_id                  uuid        not null references public.businesses (id) on delete cascade,
  source_id                    uuid,
  job_queue                    text,
  job_msg_id                   bigint,
  purpose                      text        not null check (purpose ~ '^[a-z_][a-z0-9_]*$'),
  attempt                      smallint    not null check (attempt between 1 and 2),
  model_requested              text        not null check (length(model_requested) between 1 and 100),
  model_used                   text        check (length(model_used) between 1 and 100),
  prompt_version               text        not null check (prompt_version ~ '^[a-z_][a-z0-9_]*@[1-9][0-9]*$'),
  extractor_version            text        not null check (length(extractor_version) between 1 and 100),
  input_tokens                 integer     not null default 0 check (input_tokens >= 0),
  output_tokens                integer     not null default 0 check (output_tokens >= 0),
  cache_read_input_tokens      integer     not null default 0 check (cache_read_input_tokens >= 0),
  cache_creation_input_tokens  integer     not null default 0 check (cache_creation_input_tokens >= 0),
  batch                        boolean     not null default false,
  stop_reason                  text        check (length(stop_reason) <= 64),
  outcome                      text        not null check (outcome in ('ok', 'invalid', 'refused', 'truncated', 'error')),
  latency_ms                   integer     not null check (latency_ms >= 0),
  cost_micro_usd               bigint      not null check (cost_micro_usd >= 0),
  created_at                   timestamptz not null default now(),
  check ((job_queue is null) = (job_msg_id is null)),
  -- A child of its source in the same tenant (B04 rule); the link drops if the source goes.
  foreign key (business_id, source_id) references public.sources (business_id, id) on delete set null (source_id)
);
comment on table public.ai_usage is
  'One row per model attempt with its tokens and integer micro-USD cost (ADR-0009 §7). Deny-all RLS; written only by private.ai_usage_record; append-only.';

-- Cap sums: per business since 00:00 Kampala, and globally (D2). Also index the FKs.
create index ai_usage_business_created_idx on public.ai_usage (business_id, created_at);
create index ai_usage_created_idx on public.ai_usage (created_at);
create index ai_usage_business_source_idx on public.ai_usage (business_id, source_id);

alter table public.ai_usage enable row level security;
-- Deny-all, said explicitly: one restrictive policy that is never true, so the SEC-25 guard
-- ("every public table has a policy") sees a deliberate choice, not a forgotten policy.
create policy ai_usage_no_user_access on public.ai_usage as restrictive for all to anon, authenticated
  using (false) with check (false);
revoke all on table public.ai_usage from public, anon, authenticated, service_role;
grant select, insert on table public.ai_usage to kitabo_definer;

-- Records one attempt. p_row keys are the column names; cost_micro_usd arrives as a string so
-- JSON never rounds it (V37). Returns the new row's id.
create function private.ai_usage_record(p_row jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'ai_usage_record: row must be a JSON object' using errcode = '22023';
  end if;
  if jsonb_typeof(p_row -> 'cost_micro_usd') is distinct from 'string' or (p_row ->> 'cost_micro_usd') !~ '^[0-9]{1,18}$' then
    raise exception 'ai_usage_record: cost_micro_usd must be a decimal string' using errcode = '22023';
  end if;

  insert into public.ai_usage (
    business_id, source_id, job_queue, job_msg_id, purpose, attempt, model_requested, model_used,
    prompt_version, extractor_version, input_tokens, output_tokens, cache_read_input_tokens,
    cache_creation_input_tokens, batch, stop_reason, outcome, latency_ms, cost_micro_usd
  ) values (
    (p_row ->> 'business_id')::uuid,
    (p_row ->> 'source_id')::uuid,
    p_row ->> 'job_queue',
    (p_row ->> 'job_msg_id')::bigint,
    p_row ->> 'purpose',
    (p_row ->> 'attempt')::smallint,
    p_row ->> 'model_requested',
    p_row ->> 'model_used',
    p_row ->> 'prompt_version',
    p_row ->> 'extractor_version',
    coalesce((p_row ->> 'input_tokens')::integer, 0),
    coalesce((p_row ->> 'output_tokens')::integer, 0),
    coalesce((p_row ->> 'cache_read_input_tokens')::integer, 0),
    coalesce((p_row ->> 'cache_creation_input_tokens')::integer, 0),
    coalesce((p_row ->> 'batch')::boolean, false),
    p_row ->> 'stop_reason',
    p_row ->> 'outcome',
    (p_row ->> 'latency_ms')::integer,
    (p_row ->> 'cost_micro_usd')::bigint
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Spend since p_since (00:00 Kampala, computed by the caller's injected clock), for one business
-- and for all of them. Text, so PostgREST never rounds the sums (V53).
create function private.ai_spend_today(p_business_id uuid, p_since timestamptz)
returns table (business_micro_usd text, global_micro_usd text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_business_id is null or p_since is null then
    raise exception 'ai_spend_today: business_id and since are required' using errcode = '22023';
  end if;
  business_micro_usd := (select coalesce(sum(u.cost_micro_usd), 0)::text from public.ai_usage u
                          where u.business_id = p_business_id and u.created_at >= p_since);
  global_micro_usd := (select coalesce(sum(u.cost_micro_usd), 0)::text from public.ai_usage u
                        where u.created_at >= p_since);
  return next;
end;
$$;

-- Data API wrappers: invoker rights, service_role only (the system client).
create function public.ai_usage_record(p_row jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select private.ai_usage_record(p_row) $$;

create function public.ai_spend_today(p_business_id uuid, p_since timestamptz)
returns table (business_micro_usd text, global_micro_usd text)
language sql stable security invoker set search_path = ''
as $$ select s.business_micro_usd, s.global_micro_usd from private.ai_spend_today(p_business_id, p_since) as s $$;

-- Grants before the owner change (V57).
revoke execute on function
  private.ai_usage_record(jsonb), private.ai_spend_today(uuid, timestamptz),
  public.ai_usage_record(jsonb), public.ai_spend_today(uuid, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function
  private.ai_usage_record(jsonb), private.ai_spend_today(uuid, timestamptz),
  public.ai_usage_record(jsonb), public.ai_spend_today(uuid, timestamptz)
  to service_role;
grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03, B04, B06)
alter function private.ai_usage_record(jsonb) owner to kitabo_definer;
alter function private.ai_spend_today(uuid, timestamptz) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
