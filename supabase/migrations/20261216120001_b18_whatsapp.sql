-- B18 · WhatsApp messaging tables and their system functions (ADR-0018, ADR-0015, SEC-02, SEC-26).
-- Plan: plans/B18-whatsapp-webhook.md (D2, D3, D6, D8). Facts: V80, V81, V82, V85.
-- System identity and audit tables (ADR-0018): `private`, deny-all RLS, no API-role privileges,
-- reached only through the definer functions below via service_role wrappers in `public`.
-- A person's WhatsApp address is their BSUID; phones exist only as HMAC + mask (dom §9).
-- No function here takes a business_id from its input (SEC-26): B19's link sets it.

create table private.wa_contacts (
  wa_user_id       text        primary key check (wa_user_id ~ '^[A-Z]{2}\.[A-Za-z0-9]{1,128}$'),
  -- HMAC-SHA256(PHONE_HASH_PEPPER, "phone:" + E.164) as hex; absent for username-only users (V82).
  phone_hash       text        check (phone_hash ~ '^[0-9a-f]{64}$'),
  phone_masked     text        check (phone_masked ~ '^[0-9]{1,6}X{1,12}[0-9]{3}$'),
  first_seen_at    timestamptz not null default now(),
  -- Drives the 24-hour customer service window (V85).
  last_inbound_at  timestamptz,
  -- Set when Meta regenerates the BSUID after a number change (V82).
  previous_user_id text        check (previous_user_id ~ '^[A-Z]{2}\.[A-Za-z0-9]{1,128}$')
);
create index wa_contacts_phone_hash_idx on private.wa_contacts (phone_hash) where phone_hash is not null;
comment on table private.wa_contacts is
  'WhatsApp senders by BSUID. System identity table (ADR-0018): deny-all RLS, no raw phone.';

create table private.inbound_messages (
  id               uuid        primary key default gen_random_uuid(),
  -- Meta retries for 7 days and may send duplicates (V80): one row per wamid (invariant 8).
  wa_message_id    text        not null check (char_length(wa_message_id) between 1 and 256),
  wa_user_id       text        not null references private.wa_contacts (wa_user_id),
  phone_number_id  text        not null check (phone_number_id ~ '^[0-9]{1,32}$'),
  type             text        not null check (type ~ '^[a-z_]{1,32}$'),
  sent_at          timestamptz not null,
  received_at      timestamptz not null default now(),
  -- Phones hashed and masked, names dropped (D5); bodies and media ids kept for B19/B20.
  payload_redacted jsonb       not null check (jsonb_typeof(payload_redacted) = 'object'
                                               and octet_length(payload_redacted::text) <= 65536),
  status           text        not null default 'received'
                               check (status in ('received', 'parked', 'processed', 'failed')),
  constraint inbound_messages_wa_message_id_key unique (wa_message_id)
);
create index inbound_messages_wa_user_id_idx on private.inbound_messages (wa_user_id);
comment on table private.inbound_messages is
  'WhatsApp messages received, redacted. System audit table (ADR-0018, SEC-20): deny-all RLS.';

create table private.outbound_messages (
  id               uuid        primary key default gen_random_uuid(),
  idempotency_key  text        not null check (idempotency_key ~ '^[A-Za-z0-9:._-]{8,200}$'),
  -- Set later from the job row, never from a payload (SEC-26). No FK: B29 purges by business_id.
  business_id      uuid,
  wa_user_id       text        not null references private.wa_contacts (wa_user_id),
  category         text        check (category ~ '^[a-z_]{1,40}$'),
  pricing_type     text        check (pricing_type ~ '^[a-z_]{1,40}$'),
  template_name    text        check (template_name ~ '^[a-z0-9_]{1,512}$'),
  wa_message_id    text        check (char_length(wa_message_id) between 1 and 256),
  status           text        not null default 'pending'
                               check (status in ('pending', 'sent', 'delivered', 'read', 'played', 'failed')),
  status_rank      smallint    not null default 0 check (status_rank between 0 and 4),
  error_code       text        check (error_code ~ '^[0-9A-Za-z_]{1,32}$'),
  -- Prices are open (Q6): stays null until we know them (ADR-0008 when set).
  cost_minor       bigint      check (cost_minor >= 0),
  cost_currency    char(3)     check (cost_currency ~ '^[A-Z]{3}$'),
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  updated_at       timestamptz not null default now(),
  constraint outbound_messages_idempotency_key_key unique (idempotency_key),
  constraint outbound_messages_wa_message_id_key unique (wa_message_id),
  constraint outbound_messages_cost_pair check ((cost_minor is null) = (cost_currency is null))
);
create index outbound_messages_wa_user_id_idx on private.outbound_messages (wa_user_id);
create index outbound_messages_business_id_idx on private.outbound_messages (business_id);
comment on table private.outbound_messages is
  'WhatsApp messages we sent and their delivery status. System audit table (ADR-0018): deny-all RLS.';

alter table private.wa_contacts enable row level security;
alter table private.inbound_messages enable row level security;
alter table private.outbound_messages enable row level security;
-- No policies: deny-all for every role that doesn't bypass RLS.
revoke all on table private.wa_contacts, private.inbound_messages, private.outbound_messages
  from public, anon, authenticated, service_role;
grant select, insert, update on table private.wa_contacts, private.inbound_messages, private.outbound_messages
  to kitabo_definer;

-- Rank of a delivery status: a later webhook never moves a status back (D6, V80).
create function private.wa_status_rank(p_status text)
returns smallint
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'pending' then 0 when 'sent' then 1 when 'delivered' then 2
    when 'read' then 3 when 'played' then 3 when 'failed' then 4
  end::smallint;
$$;

create function private.wa_bsuid_ok(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null and p ~ '^[A-Z]{2}\.[A-Za-z0-9]{1,128}$';
$$;

-- Stores one verified, redacted webhook delivery in one transaction (D3):
--   {"contacts":[{wa_user_id, phone_hash?, phone_masked?}],
--    "messages":[{wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload}],
--    "statuses":[{wa_message_id, status, category?, pricing_type?, error_code?}],
--    "user_changes":[{previous_user_id, wa_user_id}]}
-- New messages get one wa.ingest job each, enqueued in the same transaction, so there is never a
-- row without a job or a job without a row (invariant 8). Unknown keys are ignored (SEC-26).
create function private.wa_store_batch(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c         jsonb;
  v_m         jsonb;
  v_s         jsonb;
  v_u         jsonb;
  v_id        uuid;
  v_sent      timestamptz;
  v_rank      smallint;
  v_n         integer;
  v_inserted  integer := 0;
  v_duplicate integer := 0;
  v_applied   integer := 0;
  v_stale     integer := 0;
  v_unmatched integer := 0;
  v_now       timestamptz := pg_catalog.now();
begin
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' or pg_catalog.octet_length(p::text) > 4194304 then
    raise exception 'wa_store_batch: input must be a JSON object of at most 4 MiB' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(coalesce(p -> 'contacts', '[]')) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(p -> 'messages', '[]')) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(p -> 'statuses', '[]')) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(p -> 'user_changes', '[]')) <> 'array' then
    raise exception 'wa_store_batch: contacts, messages, statuses and user_changes must be arrays' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(coalesce(p -> 'messages', '[]')) > 1000
     or pg_catalog.jsonb_array_length(coalesce(p -> 'statuses', '[]')) > 1000
     or pg_catalog.jsonb_array_length(coalesce(p -> 'contacts', '[]')) > 1000
     or pg_catalog.jsonb_array_length(coalesce(p -> 'user_changes', '[]')) > 1000 then
    raise exception 'wa_store_batch: at most 1000 items per list (V80)' using errcode = '22023';
  end if;

  -- Contacts: insert or fill in a phone hash we didn't have. Never overwrite one with null.
  for v_c in select * from pg_catalog.jsonb_array_elements(coalesce(p -> 'contacts', '[]')) loop
    if not private.wa_bsuid_ok(v_c ->> 'wa_user_id') then
      raise exception 'wa_store_batch: contact wa_user_id must be a BSUID' using errcode = '22023';
    end if;
    insert into private.wa_contacts as w (wa_user_id, phone_hash, phone_masked)
    values (v_c ->> 'wa_user_id', v_c ->> 'phone_hash', v_c ->> 'phone_masked')
    on conflict (wa_user_id) do update
      set phone_hash   = coalesce(excluded.phone_hash, w.phone_hash),
          phone_masked = coalesce(excluded.phone_masked, w.phone_masked);
  end loop;

  -- A number change: the new BSUID inherits the old one's phone hash and window (V82).
  for v_u in select * from pg_catalog.jsonb_array_elements(coalesce(p -> 'user_changes', '[]')) loop
    if not private.wa_bsuid_ok(v_u ->> 'wa_user_id') or not private.wa_bsuid_ok(v_u ->> 'previous_user_id')
       or v_u ->> 'wa_user_id' = v_u ->> 'previous_user_id' then
      raise exception 'wa_store_batch: a user change needs two different BSUIDs' using errcode = '22023';
    end if;
    insert into private.wa_contacts as w (wa_user_id, phone_hash, phone_masked, last_inbound_at, previous_user_id)
    select v_u ->> 'wa_user_id', o.phone_hash, o.phone_masked, o.last_inbound_at, k.id
      from (select (v_u ->> 'previous_user_id') as id) as k
      left join private.wa_contacts as o on o.wa_user_id = k.id
    on conflict (wa_user_id) do update
      set previous_user_id = excluded.previous_user_id,
          phone_hash       = coalesce(w.phone_hash, excluded.phone_hash),
          phone_masked     = coalesce(w.phone_masked, excluded.phone_masked),
          last_inbound_at  = greatest(w.last_inbound_at, excluded.last_inbound_at);
    -- previous_user_id is a plain BSUID, not an FK: the old contact may never have been seen.
  end loop;

  for v_m in select * from pg_catalog.jsonb_array_elements(coalesce(p -> 'messages', '[]')) loop
    if not private.wa_bsuid_ok(v_m ->> 'wa_user_id') then
      raise exception 'wa_store_batch: message wa_user_id must be a BSUID' using errcode = '22023';
    end if;
    v_sent := least((v_m ->> 'sent_at')::timestamptz, v_now);
    insert into private.wa_contacts as w (wa_user_id, last_inbound_at)
    values (v_m ->> 'wa_user_id', v_sent)
    on conflict (wa_user_id) do update
      set last_inbound_at = greatest(w.last_inbound_at, excluded.last_inbound_at);

    v_id := null;
    insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
    values (v_m ->> 'wa_message_id', v_m ->> 'wa_user_id', v_m ->> 'phone_number_id', v_m ->> 'type',
            v_sent, coalesce(v_m -> 'payload', '{}'))
    on conflict (wa_message_id) do nothing
    returning id into v_id;

    if v_id is null then
      v_duplicate := v_duplicate + 1;
    else
      v_inserted := v_inserted + 1;
      perform private.job_enqueue('ingest', 'wa.ingest', pg_catalog.jsonb_build_object('inbound_id', v_id));
    end if;
  end loop;

  -- Statuses for our own sends: forward only (D6). Pricing is recorded whenever Meta sends it.
  for v_s in select * from pg_catalog.jsonb_array_elements(coalesce(p -> 'statuses', '[]')) loop
    v_rank := private.wa_status_rank(v_s ->> 'status');
    if v_rank is null or v_rank = 0 then
      raise exception 'wa_store_batch: unknown status' using errcode = '22023';
    end if;
    update private.outbound_messages as o
       set category     = coalesce(v_s ->> 'category', o.category),
           pricing_type = coalesce(v_s ->> 'pricing_type', o.pricing_type),
           status       = case when v_rank > o.status_rank then v_s ->> 'status' else o.status end,
           error_code   = case when v_rank > o.status_rank then coalesce(v_s ->> 'error_code', o.error_code) else o.error_code end,
           status_rank  = greatest(o.status_rank, v_rank),
           updated_at   = v_now
     where o.wa_message_id = v_s ->> 'wa_message_id'
    returning (case when v_rank >= o.status_rank and o.status = v_s ->> 'status' then 1 else 0 end) into v_n;
    if not found then
      v_unmatched := v_unmatched + 1;
    elsif v_n = 1 then
      v_applied := v_applied + 1;
    else
      v_stale := v_stale + 1;
    end if;
  end loop;

  return pg_catalog.jsonb_build_object(
    'inserted', v_inserted, 'duplicate', v_duplicate,
    'statuses_applied', v_applied, 'statuses_stale', v_stale, 'statuses_unmatched', v_unmatched);
end;
$$;

-- True when the person messaged us in the last 24 hours (V85).
create function private.wa_window_open(p_wa_user_id text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_window_open: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  return coalesce((select c.last_inbound_at > pg_catalog.now() - interval '24 hours'
                     from private.wa_contacts as c where c.wa_user_id = p_wa_user_id), false);
end;
$$;

-- Step 1 of a send (D8). Returns what the caller must do:
--   already_sent  (wa_message_id set): the key was sent before, don't send again (invariant 8)
--   outside_window: no free-form text may go out (V85)
--   send          : a pending row exists; call Graph, then wa_outbound_finish
create function private.wa_outbound_begin(p_key text, p_wa_user_id text, p_body_len integer)
returns table (action text, wa_message_id text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wamid text;
  v_found boolean;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9:._-]{8,200}$' then
    raise exception 'wa_outbound_begin: bad idempotency key' using errcode = '22023';
  end if;
  if not private.wa_bsuid_ok(p_wa_user_id) then
    raise exception 'wa_outbound_begin: wa_user_id must be a BSUID' using errcode = '22023';
  end if;
  if p_body_len is null or p_body_len < 1 or p_body_len > 4096 then
    raise exception 'wa_outbound_begin: body_len must be 1..4096' using errcode = '22023';
  end if;

  select o.wa_message_id, true into v_wamid, v_found
    from private.outbound_messages as o where o.idempotency_key = p_key for update;
  if v_found and v_wamid is not null then
    action := 'already_sent'; wa_message_id := v_wamid; return next; return;
  end if;
  if not private.wa_window_open(p_wa_user_id) then
    action := 'outside_window'; wa_message_id := null; return next; return;
  end if;
  if not coalesce(v_found, false) then
    insert into private.outbound_messages (idempotency_key, wa_user_id, category)
    values (p_key, p_wa_user_id, 'service')
    on conflict (idempotency_key) do nothing;
  end if;
  action := 'send'; wa_message_id := null; return next;
end;
$$;

-- Step 3 of a send: records Meta's wamid. A status webhook may already have advanced the row.
create function private.wa_outbound_finish(p_key text, p_wa_message_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9:._-]{8,200}$' then
    raise exception 'wa_outbound_finish: bad idempotency key' using errcode = '22023';
  end if;
  if p_wa_message_id is null or char_length(p_wa_message_id) not between 1 and 256 then
    raise exception 'wa_outbound_finish: bad wa_message_id' using errcode = '22023';
  end if;
  update private.outbound_messages as o
     set wa_message_id = p_wa_message_id,
         sent_at       = coalesce(o.sent_at, pg_catalog.now()),
         status        = case when o.status_rank < 1 then 'sent' else o.status end,
         status_rank   = greatest(o.status_rank, 1::smallint),
         updated_at    = pg_catalog.now()
   where o.idempotency_key = p_key and (o.wa_message_id is null or o.wa_message_id = p_wa_message_id);
  return found;
end;
$$;

-- Data API wrappers: invoker rights, service_role only (the webhook and the worker).
create function public.wa_store_batch(p jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_store_batch(p); $$;

create function public.wa_window_open(p_wa_user_id text)
returns boolean language sql stable security invoker set search_path = ''
as $$ select private.wa_window_open(p_wa_user_id); $$;

create function public.wa_outbound_begin(p_key text, p_wa_user_id text, p_body_len integer)
returns table (action text, wa_message_id text) language sql security invoker set search_path = ''
as $$ select b.action, b.wa_message_id from private.wa_outbound_begin(p_key, p_wa_user_id, p_body_len) as b; $$;

create function public.wa_outbound_finish(p_key text, p_wa_message_id text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_outbound_finish(p_key, p_wa_message_id); $$;

-- Grants before the owner change (V57).
revoke execute on function
  private.wa_status_rank(text),
  private.wa_bsuid_ok(text),
  private.wa_store_batch(jsonb),
  private.wa_window_open(text),
  private.wa_outbound_begin(text, text, integer),
  private.wa_outbound_finish(text, text),
  public.wa_store_batch(jsonb),
  public.wa_window_open(text),
  public.wa_outbound_begin(text, text, integer),
  public.wa_outbound_finish(text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.wa_status_rank(text), private.wa_bsuid_ok(text) to kitabo_definer;
grant execute on function
  private.wa_store_batch(jsonb),
  private.wa_window_open(text),
  private.wa_outbound_begin(text, text, integer),
  private.wa_outbound_finish(text, text),
  public.wa_store_batch(jsonb),
  public.wa_window_open(text),
  public.wa_outbound_begin(text, text, integer),
  public.wa_outbound_finish(text, text)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B07)
alter function private.wa_status_rank(text) owner to kitabo_definer;
alter function private.wa_bsuid_ok(text) owner to kitabo_definer;
alter function private.wa_store_batch(jsonb) owner to kitabo_definer;
alter function private.wa_window_open(text) owner to kitabo_definer;
alter function private.wa_outbound_begin(text, text, integer) owner to kitabo_definer;
alter function private.wa_outbound_finish(text, text) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
