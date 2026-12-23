-- B23 · Web accounts, web setup and Connect WhatsApp (ADR-0023, which supersedes ADR-0022).
-- Plan: plans/B23-auth-otp.md (Design → Data). Flows §4, §8; SEC-04, SEC-09, SEC-10, SEC-19, SEC-21, SEC-41.
--
-- Supabase owns accounts and sessions; Kitabo owns the shop, the Connect code and the number ↔ person
-- link. A web account has no phone until it connects one, so profiles' phone columns become nullable
-- (both or neither). Codes are stored only as SHA-256 hashes (invariant 12); no email is ever copied
-- into Kitabo's tables. The person always comes from the verified JWT (setup, start, status,
-- disconnect) or from the code row (claim, decide), never from a message (invariant 1, SEC-26).
--
-- private.wa_onboarding stays the link table (plan trade-off): a number is connected when its row
-- carries profile_id (state first_upload or active). Its B19 chat-setup functions are left in place
-- for the cleanup migration; the API stops calling them in step 9.

-- ---------------------------------------------------------------- drop ADR-0022's sign-in (0 rows on Frankfurt, s90)
select cron.unschedule('kitabo-web-signins-purge');
drop function public.web_signin_start(bytea, bytea, timestamptz);
drop function public.web_signin_claim(bytea, uuid, bytea, timestamptz);
drop function public.web_signin_status(uuid, bytea);
drop function public.web_signin_redeem(bytea, bytea);
drop function public.wa_inbound_finish_signin(uuid);
drop function private.web_signin_start(bytea, bytea, timestamptz);
drop function private.web_signin_claim(bytea, uuid, bytea, timestamptz);
drop function private.web_signin_status(uuid, bytea);
drop function private.web_signin_redeem(bytea, bytea);
drop function private.wa_inbound_finish_signin(uuid);
drop function private.web_signins_purge();
drop table private.web_signins;

-- ---------------------------------------------------------------- profiles: a phone only once connected
alter table public.profiles
  alter column phone_hash   drop not null,
  alter column phone_masked drop not null,
  add constraint profiles_phone_pair check ((phone_hash is null) = (phone_masked is null));
-- unique (phone_hash) stays: one number belongs to one person (nulls don't collide).

-- ---------------------------------------------------------------- the link table, both ways one-to-one
alter table private.wa_onboarding add column signup_link_sent_at timestamptz;
-- wa_user_id is the primary key (one person per number); this makes it one number per person.
create unique index wa_onboarding_profile_id_key on private.wa_onboarding (profile_id) where profile_id is not null;

-- ---------------------------------------------------------------- Connect codes
-- Life of a row: pending (code shown on the web, 10 min) → confirming (a number sent it; the Yes/No
-- buttons are out) → connected | declined. A newer code, or a start after it, makes an open one void.
create table private.wa_connect_codes (
  id          uuid        primary key default gen_random_uuid(),
  code_hash   bytea       not null unique check (octet_length(code_hash) = 32),
  user_id     uuid        not null references auth.users (id) on delete cascade,
  -- No FK to public (as B19): B29 deletes by business_id.
  business_id uuid        not null,
  -- The sender bound by the claim; only its button tap counts (SEC-19).
  wa_user_id  text        references private.wa_contacts (wa_user_id)
                          check (wa_user_id ~ '^[A-Z]{2}\.[A-Za-z0-9]{1,128}$'),
  status      text        not null default 'pending'
                          check (status in ('pending', 'confirming', 'connected', 'declined', 'void')),
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  constraint wa_connect_codes_expiry check (expires_at > created_at),
  constraint wa_connect_codes_pending_unbound check (status <> 'pending' or wa_user_id is null),
  constraint wa_connect_codes_bound check (status not in ('confirming', 'connected', 'declined') or wa_user_id is not null),
  constraint wa_connect_codes_decided check ((status in ('connected', 'declined')) = (decided_at is not null))
);
-- One open code per person.
create unique index wa_connect_codes_open_key on private.wa_connect_codes (user_id) where status in ('pending', 'confirming');
create index wa_connect_codes_user_id_idx on private.wa_connect_codes (user_id);
create index wa_connect_codes_business_id_idx on private.wa_connect_codes (business_id);
create index wa_connect_codes_wa_user_id_idx on private.wa_connect_codes (wa_user_id) where wa_user_id is not null;
create index wa_connect_codes_expires_at_idx on private.wa_connect_codes (expires_at);
comment on table private.wa_connect_codes is
  'B23, ADR-0023: one Connect WhatsApp attempt. Code hash only; the plain code is never stored.';

alter table private.wa_connect_codes enable row level security;
revoke all on table private.wa_connect_codes from public, anon, authenticated, service_role;
grant select, insert, update, delete on table private.wa_connect_codes to kitabo_definer;

-- What the functions below write, beyond B19's grants, and no more.
grant update (phone_hash, phone_masked) on public.profiles to kitabo_definer;
grant delete on table private.wa_onboarding, private.wa_contacts, private.inbound_messages, private.outbound_messages
  to kitabo_definer;

-- ---------------------------------------------------------------- helpers

-- An audit row whose actor is the signed-in person the API verified (the system client calls these
-- functions, so audit_write would record 'system'). Not callable by any API role.
create function private.audit_as_user(p_business_id uuid, p_user_id uuid, p_action text, p_entity text,
                                      p_entity_id text, p_after jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (business_id, actor_id, actor_kind, action, entity, entity_id, before, after)
  values (p_business_id, p_user_id, 'user', p_action, p_entity, p_entity_id, null, p_after);
$$;

-- Who the number is connected to: the link row's person, else a profile holding its phone hash.
create function private.wa_linked_user(p_wa_user_id text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select o.profile_id from private.wa_onboarding as o
      where o.wa_user_id = p_wa_user_id and o.profile_id is not null),
    (select p.id from private.wa_contacts as c join public.profiles as p on p.phone_hash = c.phone_hash
      where c.wa_user_id = p_wa_user_id and c.phone_hash is not null));
$$;

-- Whether the person already has a number: a link row or a phone on the profile.
create function private.wa_user_connected(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.wa_onboarding as o where o.profile_id = p_user_id)
      or exists (select 1 from public.profiles as p where p.id = p_user_id and p.phone_hash is not null);
$$;

-- ---------------------------------------------------------------- setup (web, after sign-up)

-- Profile (no phone), shop, owner membership, 4 consents, the category pack, cash plus the chosen
-- wallets, and their audit rows, in one transaction. already_set_up (nothing written) when the person
-- already owns a shop. p_user_id is the JWT's subject, passed by the API (invariant 1).
create function private.account_setup(p_user_id uuid, p_consent_version text, p_name text, p_wallets text[],
                                      p_category_pack jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name     text := pg_catalog.btrim(p_name);
  v_business uuid;
  v_kinds    public.consent_kind[] := array['terms', 'privacy', 'ai_processing', 'wa_templates']::public.consent_kind[];
  v_acc      record;
begin
  if p_user_id is null then
    raise exception 'account_setup: user id required' using errcode = '22004';
  end if;
  if p_consent_version is null or p_consent_version !~ '^[0-9a-z][0-9a-z.-]{0,31}$' then
    raise exception 'account_setup: bad consent version' using errcode = '22023';
  end if;
  if v_name is null or pg_catalog.char_length(v_name) not between 1 and 80
     or v_name ~ '[[:cntrl:]]' or v_name ~* '(https?://|www\.)' then
    raise exception 'account_setup: bad shop name' using errcode = '22023';
  end if;
  if p_wallets is null or not (p_wallets <@ array['mtn', 'airtel', 'bank']::text[]) then
    raise exception 'account_setup: wallets must be among mtn, airtel, bank' using errcode = '22023';
  end if;

  -- The profile row is the per-person lock: a concurrent second setup waits here, then sees the shop.
  insert into public.profiles (id) values (p_user_id) on conflict (id) do nothing;
  perform 1 from public.profiles as p where p.id = p_user_id for update;

  select m.business_id into v_business
    from public.memberships as m
   where m.profile_id = p_user_id and m.role = 'owner'
   order by m.created_at limit 1;
  if v_business is not null then
    return pg_catalog.jsonb_build_object('result', 'already_set_up', 'business_id', v_business);
  end if;

  insert into public.businesses (name) values (v_name) returning id into v_business;
  insert into public.memberships (business_id, profile_id, role) values (v_business, p_user_id, 'owner');
  insert into public.consents (business_id, profile_id, kind, version)
  select v_business, p_user_id, k, p_consent_version from pg_catalog.unnest(v_kinds) as k;
  perform private.seed_categories(v_business, p_category_pack);

  perform private.audit_as_user(v_business, p_user_id, 'business.created', 'business', v_business::text,
                                pg_catalog.jsonb_build_object('source', 'web_setup', 'name', v_name));
  perform private.audit_as_user(v_business, p_user_id, 'membership.created', 'membership', p_user_id::text,
                                pg_catalog.jsonb_build_object('role', 'owner'));
  perform private.audit_as_user(v_business, p_user_id, 'consent.granted', 'consent', null,
                                pg_catalog.jsonb_build_object('kinds', pg_catalog.to_jsonb(v_kinds), 'version', p_consent_version));

  for v_acc in
    insert into public.accounts (business_id, kind, provider, display_name)
    select v_business, a.kind::public.account_kind, a.provider::public.account_provider, a.display_name
      from (values ('cash', null, 'Cash', true),
                   ('mobile_money', 'mtn_momo', 'MTN MoMo', 'mtn' = any (p_wallets)),
                   ('mobile_money', 'airtel_money', 'Airtel Money', 'airtel' = any (p_wallets)),
                   ('bank', null, 'Bank account', 'bank' = any (p_wallets))) as a (kind, provider, display_name, wanted)
     where a.wanted
    returning id, kind, provider
  loop
    perform private.audit_as_user(v_business, p_user_id, 'account.created', 'account', v_acc.id::text,
                                  pg_catalog.jsonb_build_object('kind', v_acc.kind, 'provider', v_acc.provider,
                                                                'source', 'web_setup'));
  end loop;
  return pg_catalog.jsonb_build_object('result', 'ok', 'business_id', v_business);
end;
$$;

-- ---------------------------------------------------------------- Connect: start, claim, decide, status

-- A new pending code for an owner or staff member of the shop with no number yet. Voids the person's
-- older open codes. code_taken (nothing changed) when the hash is in use: the API draws again.
create function private.wa_connect_start(p_user_id uuid, p_business_id uuid, p_code_hash bytea, p_expires_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_expires_at is null or p_expires_at <= pg_catalog.now() or p_expires_at > pg_catalog.now() + interval '15 minutes' then
    raise exception 'wa_connect_start: expiry out of range' using errcode = '22023';
  end if;
  if not exists (select 1 from public.memberships as m
                  where m.business_id = p_business_id and m.profile_id = p_user_id
                    and m.role in ('owner', 'staff')) then
    return pg_catalog.jsonb_build_object('result', 'not_member');
  end if;
  if private.wa_user_connected(p_user_id) then
    return pg_catalog.jsonb_build_object('result', 'already_connected');
  end if;
  if exists (select 1 from private.wa_connect_codes as w where w.code_hash = p_code_hash) then
    return pg_catalog.jsonb_build_object('result', 'code_taken');
  end if;

  update private.wa_connect_codes as w set status = 'void'
   where w.user_id = p_user_id and w.status in ('pending', 'confirming');
  insert into private.wa_connect_codes (code_hash, user_id, business_id, expires_at)
  values (p_code_hash, p_user_id, p_business_id, p_expires_at)
  returning id into v_id;
  return pg_catalog.jsonb_build_object('result', 'ok', 'id', v_id);
end;
$$;

-- A number sent a code. confirm binds the sender and moves the row to confirming (the API then asks
-- Yes/No naming the masked email and the shop); the same sender repeating it gets confirm again.
-- A code that is unknown, expired, void or bound to another sender is invalid, as alike as possible.
create function private.wa_connect_claim(p_code_hash bytea, p_wa_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    private.wa_connect_codes%rowtype;
  v_linked uuid;
begin
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_connect_claim: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  select * into v_row from private.wa_connect_codes as w where w.code_hash = p_code_hash for update;
  if v_row.id is null or v_row.expires_at <= pg_catalog.now()
     or v_row.status not in ('pending', 'confirming')
     or (v_row.status = 'confirming' and v_row.wa_user_id <> p_wa_user_id) then
    return pg_catalog.jsonb_build_object('result', 'invalid');
  end if;

  v_linked := private.wa_linked_user(p_wa_user_id);
  if v_linked is not null then
    return pg_catalog.jsonb_build_object('result', case when v_linked = v_row.user_id then 'already_same' else 'already_other' end,
                                         'id', v_row.id, 'user_id', v_row.user_id, 'business_id', v_row.business_id);
  end if;

  if v_row.status = 'pending' then
    update private.wa_connect_codes as w set status = 'confirming', wa_user_id = p_wa_user_id where w.id = v_row.id;
  end if;
  return pg_catalog.jsonb_build_object('result', 'confirm', 'id', v_row.id, 'user_id', v_row.user_id,
                                       'business_id', v_row.business_id);
end;
$$;

-- The bound sender tapped Yes or No. Yes links the number: the contact's phone hash and mask onto the
-- profile, the link row to first_upload for the person and shop, and an audit row. Repeating the same
-- decision returns the same result; anything else is invalid.
create function private.wa_connect_decide(p_id uuid, p_wa_user_id text, p_yes boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    private.wa_connect_codes%rowtype;
  v_linked uuid;
  v_hash   text;
  v_mask   text;
begin
  if not private.wa_bsuid_ok(p_wa_user_id) or p_yes is null then
    raise exception 'wa_connect_decide: BSUID and a decision required' using errcode = '22023';
  end if;
  select * into v_row from private.wa_connect_codes as w where w.id = p_id for update;
  if v_row.id is null or v_row.wa_user_id is distinct from p_wa_user_id then
    return pg_catalog.jsonb_build_object('result', 'invalid');
  end if;
  if v_row.status = 'connected' and p_yes then
    return pg_catalog.jsonb_build_object('result', 'connected', 'business_id', v_row.business_id);
  end if;
  if v_row.status = 'declined' and not p_yes then
    return pg_catalog.jsonb_build_object('result', 'declined');
  end if;
  if v_row.status <> 'confirming' or v_row.expires_at <= pg_catalog.now() then
    return pg_catalog.jsonb_build_object('result', 'invalid');
  end if;

  if not p_yes then
    update private.wa_connect_codes as w set status = 'declined', decided_at = pg_catalog.now() where w.id = v_row.id;
    return pg_catalog.jsonb_build_object('result', 'declined');
  end if;

  v_linked := private.wa_linked_user(p_wa_user_id);
  if v_linked is not null and v_linked <> v_row.user_id then
    return pg_catalog.jsonb_build_object('result', 'already_other');
  end if;
  -- Since the claim: the person lost the role, or connected another number.
  if not exists (select 1 from public.memberships as m
                  where m.business_id = v_row.business_id and m.profile_id = v_row.user_id
                    and m.role in ('owner', 'staff'))
     or (v_linked is null and private.wa_user_connected(v_row.user_id)) then
    return pg_catalog.jsonb_build_object('result', 'invalid');
  end if;

  select c.phone_hash, c.phone_masked into v_hash, v_mask
    from private.wa_contacts as c where c.wa_user_id = p_wa_user_id;
  if v_hash is null or v_mask is null then
    v_hash := null; v_mask := null;   -- a username-only sender (V82): linked by BSUID alone
  end if;
  update public.profiles as p set phone_hash = v_hash, phone_masked = v_mask where p.id = v_row.user_id;

  -- One statement: wa_onboarding_business_after_agree ties business_id to the state.
  insert into private.wa_onboarding as o (wa_user_id, state, auth_user_id, profile_id, business_id)
  values (p_wa_user_id, 'first_upload', v_row.user_id, v_row.user_id, v_row.business_id)
  on conflict (wa_user_id) do update
     set prev_state = o.state, state = 'first_upload', auth_user_id = excluded.auth_user_id,
         profile_id = excluded.profile_id, business_id = excluded.business_id,
         wallets_pending = null, asks = 0, updated_at = pg_catalog.now();

  update private.wa_connect_codes as w set status = 'connected', decided_at = pg_catalog.now() where w.id = v_row.id;
  perform private.audit_as_user(v_row.business_id, v_row.user_id, 'whatsapp.connected', 'profile', v_row.user_id::text,
                                pg_catalog.jsonb_build_object('phone_masked', v_mask));
  return pg_catalog.jsonb_build_object('result', 'connected', 'business_id', v_row.business_id);
end;
$$;

-- What the waiting web page may know. Another person's row reads as expired.
create function private.wa_connect_status(p_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
             when w.status = 'connected' then 'connected'
             when w.status = 'declined' then 'declined'
             when w.status = 'pending' and w.expires_at > pg_catalog.now() then 'waiting'
             when w.status = 'confirming' and w.expires_at > pg_catalog.now() then 'confirming'
             else 'expired'
           end
      from private.wa_connect_codes as w
     where w.id = p_id and w.user_id = p_user_id
  ), 'expired');
$$;

-- Ends the person's link: the link row back to new_number (ids null), the profile's phone cleared, a
-- pending PDF password question dropped, and an audit row. The number is unknown again. Its uploads whose
-- reply hasn't gone out are closed, so no summary follows it and no claim of its is left to block the
-- shop's next one. The uploads themselves stay in the books.
create function private.wa_disconnect(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wa       text;
  v_business uuid;
  v_mask     text;
begin
  select o.wa_user_id, o.business_id into v_wa, v_business
    from private.wa_onboarding as o where o.profile_id = p_user_id for update;
  select p.phone_masked into v_mask from public.profiles as p where p.id = p_user_id for update;
  if v_wa is null and v_mask is null then
    return pg_catalog.jsonb_build_object('result', 'not_connected');
  end if;

  if v_wa is not null then
    update private.wa_onboarding as o
       set prev_state = o.state, state = 'new_number', auth_user_id = null, profile_id = null, business_id = null,
           wallets_pending = null, asks = 0, updated_at = pg_catalog.now()
     where o.wa_user_id = v_wa;
    delete from private.wa_pending_password as w where w.wa_user_id = v_wa;
    update private.wa_source_links as l
       set finished_at = coalesce(l.finished_at, pg_catalog.now()), summarized_at = pg_catalog.now()
     where l.wa_user_id = v_wa and l.summarized_at is null;
  end if;
  update public.profiles as p set phone_hash = null, phone_masked = null where p.id = p_user_id;

  v_business := coalesce(v_business, (select m.business_id from public.memberships as m
                                       where m.profile_id = p_user_id order by m.created_at limit 1));
  if v_business is not null then
    perform private.audit_as_user(v_business, p_user_id, 'whatsapp.disconnected', 'profile', p_user_id::text,
                                  pg_catalog.jsonb_build_object('phone_masked', v_mask));
  end if;
  return pg_catalog.jsonb_build_object('result', 'ok');
end;
$$;

-- ---------------------------------------------------------------- unknown numbers

-- True at most once per 24 h per unconnected number, and records the send time. False for a
-- connected number.
create function private.wa_unknown_reply_due(p_wa_user_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_unknown_reply_due: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  insert into private.wa_onboarding as o (wa_user_id, signup_link_sent_at)
  values (p_wa_user_id, pg_catalog.now())
  on conflict (wa_user_id) do update
     set signup_link_sent_at = pg_catalog.now(), updated_at = pg_catalog.now()
   where o.business_id is null and o.profile_id is null
     and (o.signup_link_sent_at is null or o.signup_link_sent_at <= pg_catalog.now() - interval '24 hours');
  return found;
end;
$$;

-- A message that held a code, or came from an unknown number: drop its text and media fields and mark
-- it processed in one statement (invariant 12). A retry then sees processed and changes nothing.
create function private.wa_inbound_discard(p_inbound_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.inbound_messages as i
     set payload_redacted = pg_catalog.jsonb_build_object('type', i.type, 'dropped', true),
         status           = 'processed'
   where i.id = p_inbound_id and i.status in ('received', 'parked');
  return found;
end;
$$;

-- Nightly: everything about a number that never connected, 7 days after it was first seen (ADR-0023),
-- and code rows a day past their expiry. "Never connected" means no trace of a shop anywhere: no link
-- ids, no upload, PDF password or review question, no reply sent on a shop's behalf. A number in the
-- middle of a Connect (an unexpired confirming code) is kept.
create function private.wa_unknown_purge()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gone     text[];
  v_contacts integer;
  v_codes    integer;
begin
  select coalesce(pg_catalog.array_agg(c.wa_user_id), '{}') into v_gone
    from private.wa_contacts as c
   where c.first_seen_at < pg_catalog.now() - interval '7 days'
     and not exists (select 1 from private.wa_onboarding as o where o.wa_user_id = c.wa_user_id
                        and (o.business_id is not null or o.profile_id is not null or o.auth_user_id is not null))
     and not exists (select 1 from private.wa_source_links as s where s.wa_user_id = c.wa_user_id)
     and not exists (select 1 from private.wa_pending_password as p where p.wa_user_id = c.wa_user_id)
     and not exists (select 1 from private.review_questions as q where q.wa_user_id = c.wa_user_id)
     and not exists (select 1 from private.outbound_messages as m where m.wa_user_id = c.wa_user_id and m.business_id is not null)
     and not exists (select 1 from private.wa_connect_codes as w where w.wa_user_id = c.wa_user_id
                        and (w.status = 'connected' or (w.status = 'confirming' and w.expires_at > pg_catalog.now())));

  delete from private.wa_connect_codes as w where w.wa_user_id = any (v_gone);
  delete from private.wa_onboarding as o where o.wa_user_id = any (v_gone);
  delete from private.inbound_messages as i where i.wa_user_id = any (v_gone);
  delete from private.outbound_messages as m where m.wa_user_id = any (v_gone);
  delete from private.wa_contacts as c where c.wa_user_id = any (v_gone);
  get diagnostics v_contacts = row_count;

  delete from private.wa_connect_codes as w where w.expires_at < pg_catalog.now() - interval '1 day';
  get diagnostics v_codes = row_count;
  return pg_catalog.jsonb_build_object('contacts', v_contacts, 'codes', v_codes);
end;
$$;

select cron.schedule('kitabo-wa-unknown-purge', '53 2 * * *', 'select private.wa_unknown_purge()');

-- ---------------------------------------------------------------- Data API wrappers (service_role only)

create function public.account_setup(p_user_id uuid, p_consent_version text, p_name text, p_wallets text[],
                                     p_category_pack jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.account_setup(p_user_id, p_consent_version, p_name, p_wallets, p_category_pack); $$;

create function public.wa_connect_start(p_user_id uuid, p_business_id uuid, p_code_hash bytea, p_expires_at timestamptz)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_connect_start(p_user_id, p_business_id, p_code_hash, p_expires_at); $$;

create function public.wa_connect_claim(p_code_hash bytea, p_wa_user_id text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_connect_claim(p_code_hash, p_wa_user_id); $$;

create function public.wa_connect_decide(p_id uuid, p_wa_user_id text, p_yes boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_connect_decide(p_id, p_wa_user_id, p_yes); $$;

create function public.wa_connect_status(p_id uuid, p_user_id uuid)
returns text language sql stable security invoker set search_path = ''
as $$ select private.wa_connect_status(p_id, p_user_id); $$;

create function public.wa_disconnect(p_user_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_disconnect(p_user_id); $$;

create function public.wa_unknown_reply_due(p_wa_user_id text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_unknown_reply_due(p_wa_user_id); $$;

create function public.wa_inbound_discard(p_inbound_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_inbound_discard(p_inbound_id); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)

revoke execute on function
  private.audit_as_user(uuid, uuid, text, text, text, jsonb),
  private.wa_linked_user(text),
  private.wa_user_connected(uuid),
  private.account_setup(uuid, text, text, text[], jsonb),
  private.wa_connect_start(uuid, uuid, bytea, timestamptz),
  private.wa_connect_claim(bytea, text),
  private.wa_connect_decide(uuid, text, boolean),
  private.wa_connect_status(uuid, uuid),
  private.wa_disconnect(uuid),
  private.wa_unknown_reply_due(text),
  private.wa_inbound_discard(uuid),
  private.wa_unknown_purge(),
  public.account_setup(uuid, text, text, text[], jsonb),
  public.wa_connect_start(uuid, uuid, bytea, timestamptz),
  public.wa_connect_claim(bytea, text),
  public.wa_connect_decide(uuid, text, boolean),
  public.wa_connect_status(uuid, uuid),
  public.wa_disconnect(uuid),
  public.wa_unknown_reply_due(text),
  public.wa_inbound_discard(uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  private.account_setup(uuid, text, text, text[], jsonb),
  private.wa_connect_start(uuid, uuid, bytea, timestamptz),
  private.wa_connect_claim(bytea, text),
  private.wa_connect_decide(uuid, text, boolean),
  private.wa_connect_status(uuid, uuid),
  private.wa_disconnect(uuid),
  private.wa_unknown_reply_due(text),
  private.wa_inbound_discard(uuid),
  public.account_setup(uuid, text, text, text[], jsonb),
  public.wa_connect_start(uuid, uuid, bytea, timestamptz),
  public.wa_connect_claim(bytea, text),
  public.wa_connect_decide(uuid, text, boolean),
  public.wa_connect_status(uuid, uuid),
  public.wa_disconnect(uuid),
  public.wa_unknown_reply_due(text),
  public.wa_inbound_discard(uuid)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B23)
alter function private.audit_as_user(uuid, uuid, text, text, text, jsonb) owner to kitabo_definer;
alter function private.wa_linked_user(text) owner to kitabo_definer;
alter function private.wa_user_connected(uuid) owner to kitabo_definer;
alter function private.account_setup(uuid, text, text, text[], jsonb) owner to kitabo_definer;
alter function private.wa_connect_start(uuid, uuid, bytea, timestamptz) owner to kitabo_definer;
alter function private.wa_connect_claim(bytea, text) owner to kitabo_definer;
alter function private.wa_connect_decide(uuid, text, boolean) owner to kitabo_definer;
alter function private.wa_connect_status(uuid, uuid) owner to kitabo_definer;
alter function private.wa_disconnect(uuid) owner to kitabo_definer;
alter function private.wa_unknown_reply_due(text) owner to kitabo_definer;
alter function private.wa_inbound_discard(uuid) owner to kitabo_definer;
alter function private.wa_unknown_purge() owner to kitabo_definer;
revoke create on schema private from kitabo_definer;

-- pg_cron runs jobs as postgres. A grant to postgres made before the owner change is folded into the
-- new owner's rights, so it goes here, from the owner (as in B19's sweep grant).
set role kitabo_definer;
grant execute on function private.wa_unknown_purge() to postgres;
reset role;

-- ---------------------------------------------------------------- B20's link reader, once numbers can leave

-- Replaced as its owner (as in B22), which needs CREATE on private; owner, grants and search_path stay.
-- One change: null too once the number no longer keeps this shop's books, so a job still running for a
-- disconnected number has no one to write to.
grant create on schema private to kitabo_definer;
set role kitabo_definer;
create or replace function private.wa_source_link(p_source uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
           'source_id', l.source_id, 'business_id', l.business_id, 'inbound_id', l.inbound_id,
           'wa_user_id', l.wa_user_id, 'waiting_for', l.waiting_for, 'finished_at', l.finished_at,
           'summarized_at', l.summarized_at)
    from private.wa_source_links as l
   where l.source_id = p_source and l.business_id = private.wa_upload_business(l.wa_user_id);
$$;
reset role;
revoke create on schema private from kitabo_definer;
