-- B23 · Web sign-in that starts in WhatsApp (ADR-0022, flows §4, SEC-10, SEC-19, SEC-21).
-- Plan: plans/B23-auth-otp.md (D1, D3, D4, D5). Facts: V111.
-- An infra table (ADR-0015): `private`, deny-all RLS, no API-role privileges, reached only through
-- the definer functions below via service_role wrappers in `public`.
--
-- Kitabo stores only SHA-256 hashes (32 bytes) of the code, the browser secret and the link token;
-- the API makes and hashes them (invariant 12). The Supabase token_hash is minted at redeem and
-- never stored here (D3).
--
-- Life of a row: pending (code shown in the browser, 10 min) → linked (a member sent the code from
-- WhatsApp; link valid 5 min) → redeemed (the same browser's secret came back with the link).
-- Each step is a single compare-and-set statement, so a claim succeeds once per code and a redeem
-- once per link (invariant 8). user_id is set only by the claim, from the verified sender (SEC-26).

create table private.web_signins (
  id              uuid        primary key default gen_random_uuid(),
  code_hash       bytea       not null unique check (octet_length(code_hash) = 32),
  secret_hash     bytea       not null check (octet_length(secret_hash) = 32),
  code_expires_at timestamptz not null,
  user_id         uuid        references auth.users (id) on delete cascade,
  link_hash       bytea       unique check (octet_length(link_hash) = 32),
  link_expires_at timestamptz,
  status          text        not null default 'pending' check (status in ('pending', 'linked', 'redeemed')),
  created_at      timestamptz not null default now(),
  redeemed_at     timestamptz,
  check ((status = 'pending') = (user_id is null)),
  check ((status = 'pending') = (link_hash is null)),
  check ((link_hash is null) = (link_expires_at is null)),
  check ((status = 'redeemed') = (redeemed_at is not null))
);
create index web_signins_user_id_idx on private.web_signins (user_id);
create index web_signins_created_at_idx on private.web_signins (created_at);
comment on table private.web_signins is
  'B23, ADR-0022: one web sign-in attempt. Hashes only; no plain code, secret, link token or Supabase token.';

alter table private.web_signins enable row level security;
revoke all on table private.web_signins from public, anon, authenticated, service_role;
grant select, insert, update, delete on table private.web_signins to kitabo_definer;
grant select (business_id, profile_id) on public.memberships to kitabo_definer;

-- ---------------------------------------------------------------- functions

-- start: a new pending row. Null when the code hash is already taken (the API draws a new code).
create function private.web_signin_start(p_code_hash bytea, p_secret_hash bytea, p_code_expires_at timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_code_expires_at <= pg_catalog.now() or p_code_expires_at > pg_catalog.now() + interval '15 minutes' then
    raise exception 'web_signin_start: expiry out of range' using errcode = '22023';
  end if;
  insert into private.web_signins (code_hash, secret_hash, code_expires_at)
  values (p_code_hash, p_secret_hash, p_code_expires_at)
  on conflict (code_hash) do nothing
  returning id into v_id;
  return v_id;
end;
$$;

-- claim: true only for a pending, unexpired code and a user who is a member of some business
-- (SEC-21, D5). Sets the link and moves the row to linked. The first claim wins. A retry of the same
-- claim (same user, same link hash: the API derives the link token from the inbound message, so a
-- re-run job recomputes it) is true again while the link is unexpired, and changes nothing.
create function private.web_signin_claim(p_code_hash bytea, p_user_id uuid, p_link_hash bytea, p_link_expires_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_link_expires_at <= pg_catalog.now() or p_link_expires_at > pg_catalog.now() + interval '10 minutes' then
    raise exception 'web_signin_claim: expiry out of range' using errcode = '22023';
  end if;
  update private.web_signins as w
     set status = 'linked', user_id = p_user_id, link_hash = p_link_hash, link_expires_at = p_link_expires_at
   where w.code_hash = p_code_hash
     and w.status = 'pending'
     and w.code_expires_at > pg_catalog.now()
     and exists (select 1 from public.memberships as m where m.profile_id = p_user_id);
  get diagnostics v_n = row_count;
  if v_n = 1 then return true; end if;
  return exists (select 1 from private.web_signins as w
                  where w.code_hash = p_code_hash and w.status = 'linked' and w.user_id = p_user_id
                    and w.link_hash = p_link_hash and w.link_expires_at > pg_catalog.now());
end;
$$;

-- status: what the waiting browser may know. A wrong secret looks exactly like an expired row.
create function private.web_signin_status(p_id uuid, p_secret_hash bytea)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
             when w.status = 'pending' and w.code_expires_at > pg_catalog.now() then 'waiting'
             when w.status = 'linked' and w.link_expires_at > pg_catalog.now() then 'link_sent'
             else 'expired'
           end
      from private.web_signins as w
     where w.id = p_id and w.secret_hash = p_secret_hash
  ), 'expired');
$$;

-- redeem: ok (once) for a linked, unexpired link whose browser secret matches, marking it redeemed
-- and writing one audit row per business the user belongs to (invariant 13, no secrets in it).
-- other_device when the link is good but the secret isn't (the link stays usable from the right
-- browser); invalid otherwise.
create function private.web_signin_redeem(p_link_hash bytea, p_secret_hash bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_user uuid;
begin
  update private.web_signins as w
     set status = 'redeemed', redeemed_at = pg_catalog.now()
   where w.link_hash = p_link_hash
     and w.status = 'linked'
     and w.link_expires_at > pg_catalog.now()
     and w.secret_hash = p_secret_hash
  returning w.id, w.user_id into v_id, v_user;

  if v_id is not null then
    insert into public.audit_log (business_id, actor_id, actor_kind, action, entity, entity_id, before, after)
    select m.business_id, v_user, 'user', 'auth.web_signin', 'web_signin', v_id::text, null,
           pg_catalog.jsonb_build_object('method', 'whatsapp_link')
      from public.memberships as m
     where m.profile_id = v_user;
    return pg_catalog.jsonb_build_object('outcome', 'ok', 'user_id', v_user);
  end if;

  if exists (select 1 from private.web_signins as w
              where w.link_hash = p_link_hash and w.status = 'linked' and w.link_expires_at > pg_catalog.now()) then
    return pg_catalog.jsonb_build_object('outcome', 'other_device');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'invalid');
end;
$$;

-- A member's sign-in message carries the code in plain text: once the reply is out, drop its body
-- and mark it processed in one statement (invariant 12). A retry then sees processed and stops.
create function private.wa_inbound_finish_signin(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.inbound_messages as i
     set payload_redacted = pg_catalog.jsonb_build_object('type', i.type, 'dropped', true),
         status           = 'processed'
   where i.id = p_id and i.status = 'received';
  return found;
end;
$$;

-- Old rows go nightly: nothing in a row is useful after a day.
create function private.web_signins_purge()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from private.web_signins as w where w.created_at < pg_catalog.now() - interval '1 day';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

select cron.schedule('kitabo-web-signins-purge', '41 2 * * *', 'select private.web_signins_purge()');

-- ---------------------------------------------------------------- Data API wrappers (service_role only)

create function public.web_signin_start(p_code_hash bytea, p_secret_hash bytea, p_code_expires_at timestamptz)
returns uuid language sql security invoker set search_path = ''
as $$ select private.web_signin_start(p_code_hash, p_secret_hash, p_code_expires_at); $$;

create function public.web_signin_claim(p_code_hash bytea, p_user_id uuid, p_link_hash bytea, p_link_expires_at timestamptz)
returns boolean language sql security invoker set search_path = ''
as $$ select private.web_signin_claim(p_code_hash, p_user_id, p_link_hash, p_link_expires_at); $$;

create function public.web_signin_status(p_id uuid, p_secret_hash bytea)
returns text language sql stable security invoker set search_path = ''
as $$ select private.web_signin_status(p_id, p_secret_hash); $$;

create function public.web_signin_redeem(p_link_hash bytea, p_secret_hash bytea)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.web_signin_redeem(p_link_hash, p_secret_hash); $$;

create function public.wa_inbound_finish_signin(p_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_inbound_finish_signin(p_id); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)

revoke execute on function
  private.web_signin_start(bytea, bytea, timestamptz),
  private.web_signin_claim(bytea, uuid, bytea, timestamptz),
  private.web_signin_status(uuid, bytea),
  private.web_signin_redeem(bytea, bytea),
  private.web_signins_purge(),
  private.wa_inbound_finish_signin(uuid),
  public.wa_inbound_finish_signin(uuid),
  public.web_signin_start(bytea, bytea, timestamptz),
  public.web_signin_claim(bytea, uuid, bytea, timestamptz),
  public.web_signin_status(uuid, bytea),
  public.web_signin_redeem(bytea, bytea)
  from public, anon, authenticated, service_role;
grant execute on function
  private.web_signin_start(bytea, bytea, timestamptz),
  private.web_signin_claim(bytea, uuid, bytea, timestamptz),
  private.web_signin_status(uuid, bytea),
  private.web_signin_redeem(bytea, bytea),
  private.wa_inbound_finish_signin(uuid),
  public.web_signin_start(bytea, bytea, timestamptz),
  public.web_signin_claim(bytea, uuid, bytea, timestamptz),
  public.web_signin_status(uuid, bytea),
  public.web_signin_redeem(bytea, bytea),
  public.wa_inbound_finish_signin(uuid)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B22)
alter function private.web_signin_start(bytea, bytea, timestamptz) owner to kitabo_definer;
alter function private.web_signin_claim(bytea, uuid, bytea, timestamptz) owner to kitabo_definer;
alter function private.web_signin_status(uuid, bytea) owner to kitabo_definer;
alter function private.web_signin_redeem(bytea, bytea) owner to kitabo_definer;
alter function private.web_signins_purge() owner to kitabo_definer;
alter function private.wa_inbound_finish_signin(uuid) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;

-- ---------------------------------------------------------------- pre-auth rate limits (B06 foresaw this)
-- The per-IP limit on /v1/auth/wa/* and the per-account link limit run on the system client
-- (service_role). Only the owner may grant on the private function (as in B19's sweep grant).
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;
set role kitabo_definer;
grant execute on function private.rate_limit_hit(text, integer, integer) to service_role;
-- pg_cron runs jobs as postgres. A grant to postgres made before the owner change is folded into
-- the new owner's rights, so it goes here, from the owner (as in B19's sweep grant).
grant execute on function private.web_signins_purge() to postgres;
reset role;
