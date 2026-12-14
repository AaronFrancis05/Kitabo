-- B06 · rate limits: an infrastructure table without business_id (ADR-0015, SEC-04).
-- Plan: plans/B06-api-foundation.md. Facts: V55, V57.
-- The table lives in the unexposed `private` schema, so PostgREST can't reach it at all; the
-- definer function that counts lives there too (V55). The only entry from the Data API is the
-- SECURITY INVOKER wrapper public.rate_limit_hit, granted to `authenticated` only.

create table private.rate_limits (
  -- HMAC-SHA256(secret, "<scope>:<id>") as hex: no raw user, IP or phone is stored (ADR-0015).
  key_hash     text        not null check (key_hash ~ '^[0-9a-f]{64}$'),
  window_start timestamptz not null,
  count        integer     not null check (count > 0),
  primary key (key_hash, window_start)
);
comment on table private.rate_limits is
  'Fixed-window request counters. Infra table: no business_id, deny-all RLS, reached only via private.rate_limit_hit (ADR-0015).';

alter table private.rate_limits enable row level security;
-- No policies: deny-all for every role that doesn't bypass RLS.
revoke all on table private.rate_limits from public, anon, authenticated, service_role;
grant select, insert, update, delete on table private.rate_limits to kitabo_definer;

-- Counts one hit for p_key_hash in the current fixed window and says whether it is allowed.
-- Deletes the key's older windows inline (a scheduled purge of idle keys comes in B07).
create function private.rate_limit_hit(p_key_hash text, p_limit integer, p_window_s integer)
returns table (allowed boolean, retry_after_s integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now    timestamptz := pg_catalog.now();
  v_window timestamptz;
  v_count  integer;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'rate_limit_hit: key_hash must be 64 lowercase hex chars' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 10000 then
    raise exception 'rate_limit_hit: limit must be 1..10000' using errcode = '22023';
  end if;
  if p_window_s is null or p_window_s < 1 or p_window_s > 86400 then
    raise exception 'rate_limit_hit: window_s must be 1..86400' using errcode = '22023';
  end if;

  v_window := pg_catalog.date_bin(pg_catalog.make_interval(secs => p_window_s), v_now, timestamptz 'epoch');

  insert into private.rate_limits as r (key_hash, window_start, count)
  values (p_key_hash, v_window, 1)
  on conflict (key_hash, window_start)
    do update set count = least(r.count + 1, 1000000)
  returning r.count into v_count;

  delete from private.rate_limits
   where key_hash = p_key_hash and window_start < v_window;

  allowed := v_count <= p_limit;
  retry_after_s := case
    when allowed then 0
    else greatest(1, pg_catalog.ceil(extract(epoch from
           (v_window + pg_catalog.make_interval(secs => p_window_s) - v_now)))::integer)
  end;
  return next;
end;
$$;

-- The Data API entry point. Invoker rights: it runs as the caller, who may execute only the
-- private function, which alone touches the table.
create function public.rate_limit_hit(p_key_hash text, p_limit integer, p_window_s integer)
returns table (allowed boolean, retry_after_s integer)
language sql
security invoker
set search_path = ''
as $$
  select h.allowed, h.retry_after_s from private.rate_limit_hit(p_key_hash, p_limit, p_window_s) as h;
$$;

-- Grants before the owner change (V57). anon gets nothing: pre-auth limits (IP, phone, share
-- token) will go through the system client (B23, B26).
revoke execute on function private.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function private.rate_limit_hit(text, integer, integer) to authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to authenticated;
grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03, B04)
alter function private.rate_limit_hit(text, integer, integer) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
