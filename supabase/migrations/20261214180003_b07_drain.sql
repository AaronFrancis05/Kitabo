-- B07 · the signed drain trigger: nonces, signing, the kick and the pg_cron schedule
-- (ADR-0003, SEC-36, flows §7). Plan: plans/B07-job-system.md (D11–D13). Facts: V18, V66.
-- Every minute pg_cron calls private.drain_kick(), which POSTs a signed empty body to the API's
-- /internal/jobs/drain. With no Vault secrets set it does nothing, so local, CI and a fresh
-- hosted push stay quiet until the user sets kitabo_drain_url and kitabo_drain_secret.

-- Nonces seen in the last 5 minutes, so a captured drain request can't be replayed (SEC-36).
create table private.drain_nonces (
  nonce   text        primary key check (nonce ~ '^[0-9a-f]{32,128}$'),
  seen_at timestamptz not null default now()
);
comment on table private.drain_nonces is
  'Drain request nonces, kept 5 minutes. Infra table: deny-all RLS, reached only via private.drain_nonce_use (ADR-0015).';
alter table private.drain_nonces enable row level security;
revoke all on table private.drain_nonces from public, anon, authenticated, service_role;
grant select, insert, delete on table private.drain_nonces to kitabo_definer;

-- True the first time a nonce is seen, false after. Purges nonces older than 5 minutes.
create function private.drain_nonce_use(p_nonce text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new text;
begin
  if p_nonce is null or p_nonce !~ '^[0-9a-f]{32,128}$' then
    raise exception 'drain_nonce_use: nonce must be 32..128 lowercase hex chars' using errcode = '22023';
  end if;
  delete from private.drain_nonces where seen_at < pg_catalog.now() - interval '5 minutes';
  insert into private.drain_nonces (nonce) values (p_nonce)
  on conflict (nonce) do nothing
  returning nonce into v_new;
  return v_new is not null;
end;
$$;

create function public.drain_nonce_use(p_nonce text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.drain_nonce_use(p_nonce); $$;

-- Hex HMAC-SHA256 over "<ts>.<nonce>.<body>", the same string the API verifies (SEC-36).
create function private.drain_sign(p_ts bigint, p_nonce text, p_body text, p_secret text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(
    extensions.hmac(p_ts::text || '.' || p_nonce || '.' || p_body, p_secret, 'sha256'), 'hex');
$$;

-- Sends one signed drain request through pg_net, or does nothing if either secret is missing.
-- Invoker rights: only postgres (which owns the cron job) may run it; it reads Vault as postgres.
create function private.drain_kick()
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
  v_ts     bigint;
  v_nonce  text;
  -- pg_net sends a jsonb body as its text form; '{}' has exactly one, so the signed bytes match.
  v_body   constant text := '{}';
begin
  select s.decrypted_secret into v_url from vault.decrypted_secrets as s where s.name = 'kitabo_drain_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets as s where s.name = 'kitabo_drain_secret';
  if v_url is null or v_secret is null or v_url = '' or v_secret = '' then
    return null;
  end if;
  v_ts := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()))::bigint;
  v_nonce := pg_catalog.encode(extensions.gen_random_bytes(16), 'hex');
  return net.http_post(
    url := v_url,
    body := v_body::jsonb,
    params := '{}'::jsonb,
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Kitabo-Timestamp', v_ts::text,
      'X-Kitabo-Nonce', v_nonce,
      'X-Kitabo-Signature', private.drain_sign(v_ts, v_nonce, v_body, v_secret)),
    timeout_milliseconds := 10000);
end;
$$;

revoke execute on function
  private.drain_nonce_use(text),
  public.drain_nonce_use(text),
  private.drain_sign(bigint, text, text, text),
  private.drain_kick()
  from public, anon, authenticated, service_role;
grant execute on function private.drain_nonce_use(text), public.drain_nonce_use(text) to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03, B04, B06)
alter function private.drain_nonce_use(text) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;

-- One drain per minute (V18: at most 8 concurrent jobs). Scheduling by name replaces, never duplicates.
select cron.schedule('kitabo-drain', '* * * * *', 'select private.drain_kick()');
