-- B19 · WhatsApp onboarding state and its transitions (flows §8, ADR-0018, SEC-03, SEC-26, SEC-48).
-- Plan: plans/B19-onboarding-consent.md (D3, D6, D8, D9, D11). Facts: V82, V91.
-- A system table (ADR-0018): `private`, deny-all RLS, no API-role privileges, reached only through
-- the definer functions below via service_role wrappers in `public`.
--
-- Every transition is compare-and-set (D9, invariants 8 and 9): it locks the row and applies only
-- when the state is the one expected. Each row also remembers the inbound message that caused its
-- last change (`last_inbound_id`, `prev_state`), so a retried job for the same message gets
-- `replay` and can send the same replies again, while any other late message gets `stale`.
-- business_id is set only by wa_onboarding_agree, never taken from input (SEC-26).

create table private.wa_onboarding (
  wa_user_id      text        primary key references private.wa_contacts (wa_user_id),
  state           text        not null default 'new_number'
                              check (state in ('new_number', 'consent_pending', 'declined', 'business_name',
                                               'wallets', 'wallets_bank', 'first_upload', 'active')),
  prev_state      text        check (prev_state in ('new_number', 'consent_pending', 'declined', 'business_name',
                                                    'wallets', 'wallets_bank', 'first_upload', 'active')),
  last_inbound_id uuid        references private.inbound_messages (id),
  -- Generated here before the Auth admin call and reused by every retry of it (D3, V91).
  auth_user_id    uuid,
  -- No FKs to public: B29 deletes by business_id (as outbound_messages).
  profile_id      uuid,
  business_id     uuid,
  wallets_pending text        check (wallets_pending in ('mtn', 'airtel', 'both')),
  asks            smallint    not null default 0 check (asks between 0 and 3),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- A business exists exactly from "I agree" on.
  constraint wa_onboarding_business_after_agree check (
    (state in ('business_name', 'wallets', 'wallets_bank', 'first_upload', 'active')) = (business_id is not null)),
  constraint wa_onboarding_profile_with_business check ((business_id is null) = (profile_id is null)),
  constraint wa_onboarding_wallets_pending check (state <> 'wallets_bank' or wallets_pending is not null)
);
create index wa_onboarding_last_inbound_id_idx on private.wa_onboarding (last_inbound_id);
create index wa_onboarding_business_id_idx on private.wa_onboarding (business_id);
comment on table private.wa_onboarding is
  'WhatsApp onboarding state per BSUID (flows §8). System table (ADR-0018): deny-all RLS.';

alter table private.wa_onboarding enable row level security;
revoke all on table private.wa_onboarding from public, anon, authenticated, service_role;
grant select, insert, update on table private.wa_onboarding to kitabo_definer;

-- What the transitions write in public, and no more.
grant select, insert, update on public.businesses to kitabo_definer;
grant select, insert on public.profiles, public.consents, public.accounts to kitabo_definer;
grant insert on public.memberships to kitabo_definer;

-- ---------------------------------------------------------------- helpers

-- The row as the worker sees it, plus whether the contact has a phone (D7). Null when absent.
create function private.wa_ob_row(p_wa_user_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
           'state', o.state, 'prev_state', o.prev_state, 'last_inbound_id', o.last_inbound_id,
           'auth_user_id', o.auth_user_id, 'business_id', o.business_id, 'wallets_pending', o.wallets_pending,
           'asks', o.asks, 'has_phone', c.phone_hash is not null)
    from private.wa_onboarding as o
    join private.wa_contacts as c on c.wa_user_id = o.wa_user_id
   where o.wa_user_id = p_wa_user_id;
$$;

-- Locks the row and says what a transition from p_expected caused by p_inbound_id must do:
-- 'apply', 'replay' (this message already moved the row) or 'stale' (the state moved on).
create function private.wa_ob_claim(p_wa_user_id text, p_inbound_id uuid, p_expected text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_last  uuid;
begin
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_onboarding: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  -- The message must be this person's: a job can't move someone else's onboarding.
  if p_inbound_id is null or not exists (
       select 1 from private.inbound_messages as i where i.id = p_inbound_id and i.wa_user_id = p_wa_user_id) then
    raise exception 'wa_onboarding: inbound message is not this contact''s' using errcode = '22023';
  end if;
  select o.state, o.last_inbound_id into v_state, v_last
    from private.wa_onboarding as o where o.wa_user_id = p_wa_user_id for update;
  if not found then return 'stale'; end if;
  if v_last = p_inbound_id then return 'replay'; end if;
  if v_state <> p_expected then return 'stale'; end if;
  return 'apply';
end;
$$;

-- Moves a claimed row to p_to and returns the result the caller gets.
create function private.wa_ob_move(p_wa_user_id text, p_inbound_id uuid, p_to text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.wa_onboarding as o
     set prev_state = o.state, state = p_to, last_inbound_id = p_inbound_id, asks = 0, updated_at = pg_catalog.now()
   where o.wa_user_id = p_wa_user_id;
  return pg_catalog.jsonb_build_object('result', 'ok') || private.wa_ob_row(p_wa_user_id);
end;
$$;

-- The answer for a claim that is not 'apply'.
create function private.wa_ob_skip(p_wa_user_id text, p_claim text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('result', p_claim) || coalesce(private.wa_ob_row(p_wa_user_id), '{}');
$$;

-- ---------------------------------------------------------------- reads and start

create function private.wa_onboarding_get(p_wa_user_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_onboarding_get: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  return private.wa_ob_row(p_wa_user_id);
end;
$$;

-- [*] → new_number. Idempotent: an existing row is returned unchanged.
create function private.wa_onboarding_start(p_wa_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_onboarding_start: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  insert into private.wa_onboarding (wa_user_id) values (p_wa_user_id) on conflict (wa_user_id) do nothing;
  return private.wa_ob_row(p_wa_user_id);
end;
$$;

-- The same question again (D4): the state stays, asks counts up to 3.
create function private.wa_onboarding_reask(p_wa_user_id text, p_inbound_id uuid, p_expected text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, p_expected);
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  update private.wa_onboarding as o
     set prev_state = o.state, last_inbound_id = p_inbound_id, asks = least(o.asks + 1, 3), updated_at = pg_catalog.now()
   where o.wa_user_id = p_wa_user_id;
  return pg_catalog.jsonb_build_object('result', 'ok') || private.wa_ob_row(p_wa_user_id);
end;
$$;

-- ---------------------------------------------------------------- transitions (flows §8)

-- new_number → consent_pending: the greeting with the terms links goes out.
create function private.wa_onboarding_greet(p_wa_user_id text, p_inbound_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, 'new_number');
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  return private.wa_ob_move(p_wa_user_id, p_inbound_id, 'consent_pending');
end;
$$;

-- consent_pending → declined: keep only the contact's hash, mask and the decline; drop every stored
-- message body from them (flows §8). No audit_log row: it needs a business, and there is none.
create function private.wa_onboarding_decline(p_wa_user_id text, p_inbound_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, 'consent_pending');
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  update private.inbound_messages as i
     set payload_redacted = pg_catalog.jsonb_build_object('type', i.type, 'dropped', true),
         status           = case when i.status = 'parked' then 'failed' else i.status end
   where i.wa_user_id = p_wa_user_id;
  return private.wa_ob_move(p_wa_user_id, p_inbound_id, 'declined');
end;
$$;

-- The Auth user id for "I agree" (D3): made once, in consent_pending, and returned unchanged after.
-- Null when the row has none and isn't in consent_pending.
create function private.wa_onboarding_auth_user(p_wa_user_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_id    uuid;
begin
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_onboarding_auth_user: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  select o.state, o.auth_user_id into v_state, v_id
    from private.wa_onboarding as o where o.wa_user_id = p_wa_user_id for update;
  if v_id is not null or v_state is distinct from 'consent_pending' then return v_id; end if;
  v_id := gen_random_uuid();
  update private.wa_onboarding as o set auth_user_id = v_id, updated_at = pg_catalog.now()
   where o.wa_user_id = p_wa_user_id;
  return v_id;
end;
$$;

-- consent_pending → business_name: profile, business, owner membership, 4 consents and their audit
-- rows, in one transaction (D6, D9). The Auth user must exist already (profiles.id references it).
-- 'phone_taken' (nothing written) when another profile already holds this phone hash.
create function private.wa_onboarding_agree(p_wa_user_id text, p_inbound_id uuid, p_consent_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim    text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, 'consent_pending');
  v_uid      uuid;
  v_hash     text;
  v_mask     text;
  v_business uuid;
  v_kinds    public.consent_kind[] := array['terms', 'privacy', 'ai_processing', 'wa_templates']::public.consent_kind[];
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  if p_consent_version is null or p_consent_version !~ '^[0-9a-z][0-9a-z.-]{0,31}$' then
    raise exception 'wa_onboarding_agree: bad consent version' using errcode = '22023';
  end if;
  select o.auth_user_id, c.phone_hash, c.phone_masked into v_uid, v_hash, v_mask
    from private.wa_onboarding as o join private.wa_contacts as c on c.wa_user_id = o.wa_user_id
   where o.wa_user_id = p_wa_user_id;
  if v_uid is null then
    raise exception 'wa_onboarding_agree: no auth user id yet' using errcode = '22023';
  end if;
  if v_hash is null then
    raise exception 'wa_onboarding_agree: contact has no phone (D7)' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles as p where p.phone_hash = v_hash and p.id <> v_uid) then
    return private.wa_ob_skip(p_wa_user_id, 'phone_taken');
  end if;

  insert into public.profiles (id, phone_hash, phone_masked) values (v_uid, v_hash, v_mask)
  on conflict (id) do nothing;
  insert into public.businesses default values returning id into v_business;
  insert into public.memberships (business_id, profile_id, role) values (v_business, v_uid, 'owner');
  insert into public.consents (business_id, profile_id, kind, version)
  select v_business, v_uid, k, p_consent_version from pg_catalog.unnest(v_kinds) as k;

  perform private.audit_write(v_business, 'business.created', 'business', v_business::text, null,
                              pg_catalog.jsonb_build_object('source', 'wa_onboarding'));
  perform private.audit_write(v_business, 'membership.created', 'membership', v_uid::text, null,
                              pg_catalog.jsonb_build_object('role', 'owner'));
  perform private.audit_write(v_business, 'consent.granted', 'consent', null, null,
                              pg_catalog.jsonb_build_object('kinds', pg_catalog.to_jsonb(v_kinds), 'version', p_consent_version));

  -- One statement: wa_onboarding_business_after_agree ties business_id to the new state.
  update private.wa_onboarding as o
     set profile_id = v_uid, business_id = v_business,
         prev_state = o.state, state = 'business_name', last_inbound_id = p_inbound_id, asks = 0,
         updated_at = pg_catalog.now()
   where o.wa_user_id = p_wa_user_id;
  return pg_catalog.jsonb_build_object('result', 'ok') || private.wa_ob_row(p_wa_user_id);
end;
$$;

-- business_name → wallets: the shop's name, untrusted text (D11), cleaned again here.
create function private.wa_onboarding_name(p_wa_user_id text, p_inbound_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, 'business_name');
  v_name  text := pg_catalog.btrim(p_name);
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  if v_name is null or pg_catalog.char_length(v_name) not between 1 and 80
     or v_name ~ '[[:cntrl:]]' or v_name ~* '(https?://|www\.)' then
    raise exception 'wa_onboarding_name: bad business name' using errcode = '22023';
  end if;
  update public.businesses as b set name = v_name
   where b.id = (select o.business_id from private.wa_onboarding as o where o.wa_user_id = p_wa_user_id);
  perform private.audit_write(o.business_id, 'business.named', 'business', o.business_id::text,
                              pg_catalog.jsonb_build_object('name', null), pg_catalog.jsonb_build_object('name', v_name))
     from private.wa_onboarding as o where o.wa_user_id = p_wa_user_id;
  return private.wa_ob_move(p_wa_user_id, p_inbound_id, 'wallets');
end;
$$;

-- wallets → wallets_bank: which mobile money wallets (D4). Accounts wait for the bank answer.
create function private.wa_onboarding_wallets(p_wa_user_id text, p_inbound_id uuid, p_choice text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, 'wallets');
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  if p_choice is null or p_choice not in ('mtn', 'airtel', 'both') then
    raise exception 'wa_onboarding_wallets: choice must be mtn, airtel or both' using errcode = '22023';
  end if;
  update private.wa_onboarding as o set wallets_pending = p_choice where o.wa_user_id = p_wa_user_id;
  return private.wa_ob_move(p_wa_user_id, p_inbound_id, 'wallets_bank');
end;
$$;

-- wallets_bank → first_upload: cash + the chosen wallets (+ bank), each audited (ADR-0005 §4:
-- accounts only from onboarding). msisdn stays null until B20 reads a statement.
create function private.wa_onboarding_bank(p_wa_user_id text, p_inbound_id uuid, p_bank boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim    text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, 'wallets_bank');
  v_business uuid;
  v_wallets  text;
  v_acc      record;
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  if p_bank is null then
    raise exception 'wa_onboarding_bank: bank must be true or false' using errcode = '22023';
  end if;
  select o.business_id, o.wallets_pending into v_business, v_wallets
    from private.wa_onboarding as o where o.wa_user_id = p_wa_user_id;

  for v_acc in
    insert into public.accounts (business_id, kind, provider, display_name)
    select v_business, a.kind::public.account_kind, a.provider::public.account_provider, a.display_name
      from (values ('cash', null, 'Cash', true),
                   ('mobile_money', 'mtn_momo', 'MTN MoMo', v_wallets in ('mtn', 'both')),
                   ('mobile_money', 'airtel_money', 'Airtel Money', v_wallets in ('airtel', 'both')),
                   ('bank', null, 'Bank account', p_bank)) as a (kind, provider, display_name, wanted)
     where a.wanted
    returning id, kind, provider
  loop
    perform private.audit_write(v_business, 'account.created', 'account', v_acc.id::text, null,
                                pg_catalog.jsonb_build_object('kind', v_acc.kind, 'provider', v_acc.provider,
                                                              'source', 'wa_onboarding'));
  end loop;
  return private.wa_ob_move(p_wa_user_id, p_inbound_id, 'first_upload');
end;
$$;

-- ---------------------------------------------------------------- inbound rows for the worker

create function private.wa_inbound_get(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
           'id', i.id, 'wa_message_id', i.wa_message_id, 'wa_user_id', i.wa_user_id, 'type', i.type,
           'sent_at', i.sent_at, 'payload', i.payload_redacted, 'status', i.status)
    from private.inbound_messages as i where i.id = p_id;
$$;

-- received/parked → processed, parked or failed. processed and failed are final. False when the
-- row is missing or already final.
create function private.wa_inbound_set_status(p_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('processed', 'parked', 'failed') then
    raise exception 'wa_inbound_set_status: status must be processed, parked or failed' using errcode = '22023';
  end if;
  update private.inbound_messages as i set status = p_status
   where i.id = p_id and i.status in ('received', 'parked');
  return found;
end;
$$;

-- ---------------------------------------------------------------- SEC-03 sweep

-- Messages from people who haven't agreed (no row, new_number, consent_pending, declined) are kept
-- unread for 24 hours, then their content is dropped; parked or unhandled ones become failed.
create function private.wa_drop_unconsented()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update private.inbound_messages as i
     set payload_redacted = pg_catalog.jsonb_build_object('type', i.type, 'dropped', true),
         status           = case when i.status in ('received', 'parked') then 'failed' else i.status end
   where i.received_at < pg_catalog.now() - interval '24 hours'
     and coalesce(i.payload_redacted ->> 'dropped', '') <> 'true'
     and coalesce((select o.state from private.wa_onboarding as o where o.wa_user_id = i.wa_user_id), 'new_number')
         in ('new_number', 'consent_pending', 'declined');
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

select cron.schedule('kitabo-wa-drop-unconsented', '17 * * * *', 'select private.wa_drop_unconsented()');

-- ---------------------------------------------------------------- Data API wrappers (service_role only)

create function public.wa_onboarding_get(p_wa_user_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.wa_onboarding_get(p_wa_user_id); $$;

create function public.wa_onboarding_start(p_wa_user_id text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_start(p_wa_user_id); $$;

create function public.wa_onboarding_reask(p_wa_user_id text, p_inbound_id uuid, p_expected text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_reask(p_wa_user_id, p_inbound_id, p_expected); $$;

create function public.wa_onboarding_greet(p_wa_user_id text, p_inbound_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_greet(p_wa_user_id, p_inbound_id); $$;

create function public.wa_onboarding_decline(p_wa_user_id text, p_inbound_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_decline(p_wa_user_id, p_inbound_id); $$;

create function public.wa_onboarding_auth_user(p_wa_user_id text)
returns uuid language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_auth_user(p_wa_user_id); $$;

create function public.wa_onboarding_agree(p_wa_user_id text, p_inbound_id uuid, p_consent_version text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_agree(p_wa_user_id, p_inbound_id, p_consent_version); $$;

create function public.wa_onboarding_name(p_wa_user_id text, p_inbound_id uuid, p_name text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_name(p_wa_user_id, p_inbound_id, p_name); $$;

create function public.wa_onboarding_wallets(p_wa_user_id text, p_inbound_id uuid, p_choice text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_wallets(p_wa_user_id, p_inbound_id, p_choice); $$;

create function public.wa_onboarding_bank(p_wa_user_id text, p_inbound_id uuid, p_bank boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_bank(p_wa_user_id, p_inbound_id, p_bank); $$;

create function public.wa_inbound_get(p_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.wa_inbound_get(p_id); $$;

create function public.wa_inbound_set_status(p_id uuid, p_status text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_inbound_set_status(p_id, p_status); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)

revoke execute on function
  private.wa_ob_row(text),
  private.wa_ob_claim(text, uuid, text),
  private.wa_ob_move(text, uuid, text),
  private.wa_ob_skip(text, text),
  private.wa_onboarding_get(text),
  private.wa_onboarding_start(text),
  private.wa_onboarding_reask(text, uuid, text),
  private.wa_onboarding_greet(text, uuid),
  private.wa_onboarding_decline(text, uuid),
  private.wa_onboarding_auth_user(text),
  private.wa_onboarding_agree(text, uuid, text),
  private.wa_onboarding_name(text, uuid, text),
  private.wa_onboarding_wallets(text, uuid, text),
  private.wa_onboarding_bank(text, uuid, boolean),
  private.wa_inbound_get(uuid),
  private.wa_inbound_set_status(uuid, text),
  private.wa_drop_unconsented(),
  public.wa_onboarding_get(text),
  public.wa_onboarding_start(text),
  public.wa_onboarding_reask(text, uuid, text),
  public.wa_onboarding_greet(text, uuid),
  public.wa_onboarding_decline(text, uuid),
  public.wa_onboarding_auth_user(text),
  public.wa_onboarding_agree(text, uuid, text),
  public.wa_onboarding_name(text, uuid, text),
  public.wa_onboarding_wallets(text, uuid, text),
  public.wa_onboarding_bank(text, uuid, boolean),
  public.wa_inbound_get(uuid),
  public.wa_inbound_set_status(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function
  private.wa_ob_row(text),
  private.wa_ob_claim(text, uuid, text),
  private.wa_ob_move(text, uuid, text),
  private.wa_ob_skip(text, text)
  to kitabo_definer;
grant execute on function
  private.wa_onboarding_get(text),
  private.wa_onboarding_start(text),
  private.wa_onboarding_reask(text, uuid, text),
  private.wa_onboarding_greet(text, uuid),
  private.wa_onboarding_decline(text, uuid),
  private.wa_onboarding_auth_user(text),
  private.wa_onboarding_agree(text, uuid, text),
  private.wa_onboarding_name(text, uuid, text),
  private.wa_onboarding_wallets(text, uuid, text),
  private.wa_onboarding_bank(text, uuid, boolean),
  private.wa_inbound_get(uuid),
  private.wa_inbound_set_status(uuid, text),
  public.wa_onboarding_get(text),
  public.wa_onboarding_start(text),
  public.wa_onboarding_reask(text, uuid, text),
  public.wa_onboarding_greet(text, uuid),
  public.wa_onboarding_decline(text, uuid),
  public.wa_onboarding_auth_user(text),
  public.wa_onboarding_agree(text, uuid, text),
  public.wa_onboarding_name(text, uuid, text),
  public.wa_onboarding_wallets(text, uuid, text),
  public.wa_onboarding_bank(text, uuid, boolean),
  public.wa_inbound_get(uuid),
  public.wa_inbound_set_status(uuid, text)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B18)
alter function private.wa_ob_row(text) owner to kitabo_definer;
alter function private.wa_ob_claim(text, uuid, text) owner to kitabo_definer;
alter function private.wa_ob_move(text, uuid, text) owner to kitabo_definer;
alter function private.wa_ob_skip(text, text) owner to kitabo_definer;
alter function private.wa_onboarding_get(text) owner to kitabo_definer;
alter function private.wa_onboarding_start(text) owner to kitabo_definer;
alter function private.wa_onboarding_reask(text, uuid, text) owner to kitabo_definer;
alter function private.wa_onboarding_greet(text, uuid) owner to kitabo_definer;
alter function private.wa_onboarding_decline(text, uuid) owner to kitabo_definer;
alter function private.wa_onboarding_auth_user(text) owner to kitabo_definer;
alter function private.wa_onboarding_agree(text, uuid, text) owner to kitabo_definer;
alter function private.wa_onboarding_name(text, uuid, text) owner to kitabo_definer;
alter function private.wa_onboarding_wallets(text, uuid, text) owner to kitabo_definer;
alter function private.wa_onboarding_bank(text, uuid, boolean) owner to kitabo_definer;
alter function private.wa_inbound_get(uuid) owner to kitabo_definer;
alter function private.wa_inbound_set_status(uuid, text) owner to kitabo_definer;
alter function private.wa_drop_unconsented() owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
