-- B20 · media pipeline: source ↔ WhatsApp links, the password question, summary batching, and the
-- one-transaction books writer. Plan: plans/B20-media-pipeline.md (D2, D5, D6, D7, D10, D13).
-- Specs: flows §8, §10; domain.md §6, §7, §16; ADR-0017, ADR-0018; SEC-26, SEC-30.
--
-- Two kinds of function, as B16 and B18/B19:
--   * private WhatsApp system tables (ADR-0018 class): deny-all RLS, no API-role privileges, reached
--     only through SECURITY DEFINER functions owned by kitabo_definer;
--   * public book tables (sources, transactions, transaction_sources): written by SECURITY INVOKER
--     functions as service_role, so RLS-backed grants stay the only rights in play.
-- Every public wrapper is executable by service_role only (the webhook worker and job handlers).
-- SEC-26: no function trusts a business_id on its own. Links and password rows take it from the
-- source row; source_create checks it against the contact's onboarding row (verified BSUID → business).
-- Passwords are never stored: wa_pending_password holds ids and a counter, nothing else (D2).

-- ---------------------------------------------------------------- tables
create table private.wa_source_links (
  source_id     uuid        primary key,          -- no FK to public: B29 deletes by business_id
  business_id   uuid        not null,
  inbound_id    uuid        not null unique references private.inbound_messages (id),
  wa_user_id    text        not null references private.wa_contacts (wa_user_id),
  -- Stored but not readable yet (D4: image model; B22: voice).
  waiting_for   text        check (waiting_for in ('image_model', 'voice_model')),
  created_at    timestamptz not null default now(),
  -- Extraction (or the wait, or a failure) is over; the summary may report it (D5).
  finished_at   timestamptz,
  summary_claim uuid,
  summarized_at timestamptz,
  constraint wa_source_links_summary_after_finish check (summarized_at is null or finished_at is not null)
);
create index wa_source_links_open_idx on private.wa_source_links (business_id) where summarized_at is null;
create index wa_source_links_wa_user_id_idx on private.wa_source_links (wa_user_id);

-- One locked PDF per contact at a time (D2). No column can hold the password.
create table private.wa_pending_password (
  wa_user_id  text        primary key references private.wa_contacts (wa_user_id),
  business_id uuid        not null,
  source_id   uuid        not null unique,
  attempts    smallint    not null default 0 check (attempts between 0 and 3),
  asked_at    timestamptz not null default now()
);

alter table private.wa_source_links enable row level security;
alter table private.wa_pending_password enable row level security;
-- No policies: deny-all for every role that doesn't bypass RLS.
revoke all on table private.wa_source_links, private.wa_pending_password
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on table private.wa_source_links, private.wa_pending_password
  to kitabo_definer;
-- The definer helpers check a source's business and status before touching a link (SEC-26).
grant select on public.sources to kitabo_definer;

-- ---------------------------------------------------------------- definer helpers (private tables)

-- The business a contact may upload to: set only in first_upload or active (flows §8, D10).
create function private.wa_upload_business(p_wa_user_id text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.business_id from private.wa_onboarding as o
   where o.wa_user_id = p_wa_user_id and o.state in ('first_upload', 'active');
$$;

-- The source created for an inbound message, if any (ingest retries are idempotent, invariant 8).
create function private.wa_link_by_inbound(p_inbound_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.source_id from private.wa_source_links as l where l.inbound_id = p_inbound_id;
$$;

-- Records which message and contact a source came from. The business comes from the source row and
-- must match the contact's upload business; the message must be that contact's (SEC-26).
-- A duplicate is finished and summarised at once: ingest answers it directly ("already have it").
create function private.wa_link_insert(p_source uuid, p_inbound_id uuid, p_wa_user_id text, p_duplicate boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
begin
  select s.business_id into v_business from public.sources as s where s.id = p_source;
  if v_business is null then
    raise exception 'wa_link_insert: source not found' using errcode = 'P0002';
  end if;
  if private.wa_upload_business(p_wa_user_id) is distinct from v_business then
    raise exception 'wa_link_insert: the contact does not upload to this business' using errcode = '42501';
  end if;
  if not exists (select 1 from private.inbound_messages as i
                  where i.id = p_inbound_id and i.wa_user_id = p_wa_user_id) then
    raise exception 'wa_link_insert: the message is not this contact''s' using errcode = '42501';
  end if;
  insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id, finished_at, summarized_at)
  values (p_source, v_business, p_inbound_id, p_wa_user_id,
          case when p_duplicate then pg_catalog.now() end,
          case when p_duplicate then pg_catalog.now() end);
end;
$$;

-- The WhatsApp side of a source, for the job handlers. Null for a source with no link (web upload).
create function private.wa_source_link(p_source uuid)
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
    from private.wa_source_links as l where l.source_id = p_source;
$$;

-- Marks a source's link finished: extracted, failed, or waiting for a model (D4). With
-- p_summarized the owner has already been told directly, so the summary skips it.
-- False when no link exists (a web upload) or it belongs to another business.
create function private.wa_source_finish(p_business uuid, p_source uuid, p_waiting_for text, p_summarized boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_business is null or p_source is null or p_summarized is null then
    raise exception 'wa_source_finish: arguments are required' using errcode = '22004';
  end if;
  update private.wa_source_links as l
     set finished_at   = coalesce(l.finished_at, pg_catalog.now()),
         waiting_for   = coalesce(p_waiting_for, l.waiting_for),
         summarized_at = case when p_summarized then coalesce(l.summarized_at, pg_catalog.now()) else l.summarized_at end
   where l.source_id = p_source and l.business_id = p_business;
  return found;
end;
$$;

-- first_upload → active once a first source is read (D10). Compare-and-set; false if already active.
create function private.wa_onboarding_activate(p_wa_user_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.wa_onboarding as o
     set prev_state = o.state, state = 'active', updated_at = pg_catalog.now()
   where o.wa_user_id = p_wa_user_id and o.state = 'first_upload';
  return found;
end;
$$;

-- ---------------------------------------------------------------- password question (D2)

-- Asks for the password of a source that is needs_password. A newer locked file replaces an older
-- pending one; the replaced source id is returned so the caller can fail it with "send an unlocked copy".
create function private.wa_password_ask(p_business uuid, p_source uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     text;
  v_replaced uuid;
begin
  if not exists (select 1 from public.sources as s
                  where s.id = p_source and s.business_id = p_business and s.status = 'needs_password') then
    raise exception 'wa_password_ask: no locked source in this business' using errcode = '22023';
  end if;
  select l.wa_user_id into v_user from private.wa_source_links as l
   where l.source_id = p_source and l.business_id = p_business;
  if v_user is null then
    raise exception 'wa_password_ask: the source has no WhatsApp contact' using errcode = 'P0002';
  end if;
  select p.source_id into v_replaced from private.wa_pending_password as p
   where p.wa_user_id = v_user and p.source_id <> p_source;
  insert into private.wa_pending_password (wa_user_id, business_id, source_id, attempts, asked_at)
  values (v_user, p_business, p_source, 0, pg_catalog.now())
  on conflict (wa_user_id) do update
     set business_id = excluded.business_id, source_id = excluded.source_id,
         attempts = case when private.wa_pending_password.source_id = excluded.source_id
                         then private.wa_pending_password.attempts else 0 end,
         asked_at = excluded.asked_at;
  return pg_catalog.jsonb_build_object('wa_user_id', v_user, 'replaced', v_replaced);
end;
$$;

create function private.wa_password_get(p_wa_user_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('source_id', p.source_id, 'business_id', p.business_id,
                                       'attempts', p.attempts)
    from private.wa_pending_password as p where p.wa_user_id = p_wa_user_id;
$$;

-- Counts one try before the password is used. Returns the new count (1–3); null when there is no
-- pending question for this source or all 3 tries are used.
create function private.wa_password_try(p_wa_user_id text, p_source uuid)
returns integer
language sql
security definer
set search_path = ''
as $$
  update private.wa_pending_password as p set attempts = p.attempts + 1
   where p.wa_user_id = p_wa_user_id and p.source_id = p_source and p.attempts < 3
  returning p.attempts::integer;
$$;

create function private.wa_password_clear(p_wa_user_id text, p_source uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.wa_pending_password as p where p.wa_user_id = p_wa_user_id and p.source_id = p_source;
  return found;
end;
$$;

-- ---------------------------------------------------------------- summary batching (D5)

-- One reply per business. Returns {status: busy | empty | claimed, claim?, items?}:
--   an unfinished claim is returned again (the send is retried with the same key, invariant 8);
--   busy while a source started in the last hour is unfinished, or one finished within p_quiet;
--   otherwise every finished, unsummarised link is claimed.
create function private.wa_summary_claim(p_business uuid, p_quiet interval)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim uuid;
begin
  if p_business is null or p_quiet is null or p_quiet < interval '0' then
    raise exception 'wa_summary_claim: arguments are required' using errcode = '22004';
  end if;
  select l.summary_claim into v_claim from private.wa_source_links as l
   where l.business_id = p_business and l.summary_claim is not null and l.summarized_at is null
   limit 1;
  if v_claim is null then
    if exists (select 1 from private.wa_source_links as l
                where l.business_id = p_business and l.summarized_at is null
                  and ((l.finished_at is null and l.created_at > pg_catalog.now() - interval '1 hour')
                       or l.finished_at > pg_catalog.now() - p_quiet)) then
      return pg_catalog.jsonb_build_object('status', 'busy');
    end if;
    v_claim := gen_random_uuid();
    update private.wa_source_links as l set summary_claim = v_claim
     where l.business_id = p_business and l.finished_at is not null
       and l.summarized_at is null and l.summary_claim is null;
    if not found then
      return pg_catalog.jsonb_build_object('status', 'empty');
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'status', 'claimed', 'claim', v_claim,
    'items', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'source_id', l.source_id, 'wa_user_id', l.wa_user_id, 'waiting_for', l.waiting_for)
                     order by l.created_at)
                from private.wa_source_links as l where l.summary_claim = v_claim));
end;
$$;

create function private.wa_summary_done(p_claim uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update private.wa_source_links as l set summarized_at = pg_catalog.now()
   where l.summary_claim = p_claim and l.summarized_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------- invoker writers (public tables)

-- A new upload: a received source with its planned path, or a duplicate row when the business
-- already holds these bytes (unique (business_id, sha256), invariant 8). Idempotent per inbound
-- message. Returns {source_id, duplicate, duplicate_of}.
create function private.source_create(
  p_business uuid, p_inbound_id uuid, p_wa_user_id text, p_kind public.source_kind,
  p_mime text, p_bytes bigint, p_sha256 text, p_path text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_source uuid;
  v_of     uuid;
  v_status public.source_status;
begin
  if p_business is null or p_inbound_id is null or p_wa_user_id is null or p_kind is null
     or p_mime is null or p_bytes is null or p_sha256 is null or p_path is null then
    raise exception 'source_create: arguments are required' using errcode = '22004';
  end if;
  if private.wa_upload_business(p_wa_user_id) is distinct from p_business then
    raise exception 'source_create: the contact does not upload to this business' using errcode = '42501';
  end if;

  v_source := private.wa_link_by_inbound(p_inbound_id);
  if v_source is not null then
    select s.status, null into v_status, v_of from public.sources as s
     where s.id = v_source and s.business_id = p_business;
    if v_status is null then
      raise exception 'source_create: the message belongs to another business' using errcode = '42501';
    end if;
    if v_status = 'duplicate' then
      select s.id into v_of from public.sources as s
       where s.business_id = p_business and s.sha256 = p_sha256 and s.status <> 'duplicate';
    end if;
    return pg_catalog.jsonb_build_object('source_id', v_source, 'duplicate', v_status = 'duplicate',
                                         'duplicate_of', v_of);
  end if;

  select s.id into v_of from public.sources as s
   where s.business_id = p_business and s.sha256 = p_sha256 and s.status <> 'duplicate';
  if v_of is null then
    begin
      insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, status, received_via)
      values (p_business, p_kind, p_path, p_sha256, p_mime, p_bytes, 'received', 'whatsapp')
      returning id into v_source;
    exception when unique_violation then
      -- A concurrent upload of the same bytes won the race.
      select s.id into v_of from public.sources as s
       where s.business_id = p_business and s.sha256 = p_sha256 and s.status <> 'duplicate';
    end;
  end if;
  if v_of is not null then
    insert into public.sources (business_id, kind, sha256, mime, bytes, status, received_via)
    values (p_business, p_kind, p_sha256, p_mime, p_bytes, 'duplicate', 'whatsapp')
    returning id into v_source;
  end if;

  perform private.wa_link_insert(v_source, p_inbound_id, p_wa_user_id, v_of is not null);
  return pg_catalog.jsonb_build_object('source_id', v_source, 'duplicate', v_of is not null, 'duplicate_of', v_of);
end;
$$;

-- Compare-and-set status move (the B04 guard still enforces flows §10). False when the source is
-- not in p_from in this business: another run moved it first (invariant 8).
create function private.source_move(p_business uuid, p_source uuid, p_from public.source_status,
                                    p_to public.source_status, p_error text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_business is null or p_source is null or p_from is null or p_to is null then
    raise exception 'source_move: arguments are required' using errcode = '22004';
  end if;
  update public.sources as s
     set status = p_to, error = coalesce(p_error, s.error)
   where s.business_id = p_business and s.id = p_source and s.status = p_from;
  return found;
end;
$$;

-- A batch ref ('r:…', 'g:…') or a stored row's uuid → uuid. Unknown refs are an error.
create function private.books_ref(p_refs jsonb, p_x text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_x ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return p_x::uuid;
  end if;
  if p_x is null or not (p_refs ? p_x) then
    raise exception 'books_write_batch: unknown ref %', coalesce(p_x, '(null)') using errcode = '22023';
  end if;
  return (p_refs ->> p_x)::uuid;
end;
$$;

-- Writes one source's planned rows in one transaction (D6). p_ops is the flat list the API builds
-- from planBatch, applied in order:
--   {op:"insert", ref, txn:{account_id, kind, direction, amount_minor (string), currency, occurred_at,
--      description?, external_ref?, ref_leg?, line_fingerprint?, balance_after_minor (string)?,
--      transfer_group? (a 'g:' ref), category_id?, counterparty_id?, confidence_bp, confidence_signals,
--      status, extractor_version, prompt_version}, locator, excerpt?}
--   {op:"attach", to, locator, excerpt?}      proof onto an existing row (same event, ADR-0017)
--   {op:"merge", from, into}                    private.merge_transaction
--   {op:"link", out, in}                        private.link_transfer
-- Then the source becomes extracted with its retention date (D3) and its link is finished.
-- Any failure rolls back everything; a unique-key race aborts and the job re-plans (invariant 8).
-- Status and confidence are the caller's code-computed values (invariants 7, 10). Every inserted
-- row gets its proof here; the deferred trigger checks it at commit (invariant 5).
create function private.books_write_batch(p_business uuid, p_source uuid, p_ops jsonb, p_retention date)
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
  v_id       uuid;
  v_group    uuid;
  v_inserted integer := 0;
  v_attached integer := 0;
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
    return pg_catalog.jsonb_build_object('already', true, 'inserted', 0, 'attached', 0, 'refs', '{}'::jsonb);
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
        (v_t ->> 'counterparty_id')::uuid, (v_t ->> 'confidence_bp')::smallint,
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
    else
      raise exception 'books_write_batch: unknown op %', coalesce(v_op ->> 'op', '(null)') using errcode = '22023';
    end case;
  end loop;

  update public.sources as s
     set status = 'extracted', parsed_at = pg_catalog.now(), retention_delete_after = p_retention
   where s.id = p_source;
  perform private.wa_source_finish(p_business, p_source, null, false);
  return pg_catalog.jsonb_build_object('already', false, 'inserted', v_inserted, 'attached', v_attached,
                                       'refs', v_refs);
end;
$$;

-- ---------------------------------------------------------------- Data API wrappers (service_role only)
create function public.source_create(
  p_business uuid, p_inbound_id uuid, p_wa_user_id text, p_kind public.source_kind,
  p_mime text, p_bytes bigint, p_sha256 text, p_path text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.source_create(p_business, p_inbound_id, p_wa_user_id, p_kind, p_mime, p_bytes, p_sha256, p_path); $$;

create function public.source_move(p_business uuid, p_source uuid, p_from public.source_status,
                                   p_to public.source_status, p_error text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.source_move(p_business, p_source, p_from, p_to, p_error); $$;

create function public.books_write_batch(p_business uuid, p_source uuid, p_ops jsonb, p_retention date)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.books_write_batch(p_business, p_source, p_ops, p_retention); $$;

create function public.wa_source_link(p_source uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.wa_source_link(p_source); $$;

create function public.wa_source_finish(p_business uuid, p_source uuid, p_waiting_for text, p_summarized boolean)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_source_finish(p_business, p_source, p_waiting_for, p_summarized); $$;

create function public.wa_onboarding_activate(p_wa_user_id text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_activate(p_wa_user_id); $$;

create function public.wa_password_ask(p_business uuid, p_source uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_password_ask(p_business, p_source); $$;

create function public.wa_password_get(p_wa_user_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.wa_password_get(p_wa_user_id); $$;

create function public.wa_password_try(p_wa_user_id text, p_source uuid)
returns integer language sql security invoker set search_path = ''
as $$ select private.wa_password_try(p_wa_user_id, p_source); $$;

create function public.wa_password_clear(p_wa_user_id text, p_source uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_password_clear(p_wa_user_id, p_source); $$;

create function public.wa_summary_claim(p_business uuid, p_quiet interval)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_summary_claim(p_business, p_quiet); $$;

create function public.wa_summary_done(p_claim uuid)
returns integer language sql security invoker set search_path = ''
as $$ select private.wa_summary_done(p_claim); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)
revoke execute on function
  private.wa_upload_business(text),
  private.wa_link_by_inbound(uuid),
  private.wa_link_insert(uuid, uuid, text, boolean),
  private.wa_source_link(uuid),
  private.wa_source_finish(uuid, uuid, text, boolean),
  private.wa_onboarding_activate(text),
  private.wa_password_ask(uuid, uuid),
  private.wa_password_get(text),
  private.wa_password_try(text, uuid),
  private.wa_password_clear(text, uuid),
  private.wa_summary_claim(uuid, interval),
  private.wa_summary_done(uuid),
  private.source_create(uuid, uuid, text, public.source_kind, text, bigint, text, text),
  private.source_move(uuid, uuid, public.source_status, public.source_status, text),
  private.books_ref(jsonb, text),
  private.books_write_batch(uuid, uuid, jsonb, date),
  public.source_create(uuid, uuid, text, public.source_kind, text, bigint, text, text),
  public.source_move(uuid, uuid, public.source_status, public.source_status, text),
  public.books_write_batch(uuid, uuid, jsonb, date),
  public.wa_source_link(uuid),
  public.wa_source_finish(uuid, uuid, text, boolean),
  public.wa_onboarding_activate(text),
  public.wa_password_ask(uuid, uuid),
  public.wa_password_get(text),
  public.wa_password_try(text, uuid),
  public.wa_password_clear(text, uuid),
  public.wa_summary_claim(uuid, interval),
  public.wa_summary_done(uuid)
  from public, anon, authenticated, service_role;
-- wa_source_finish is called by books_write_batch (as service_role) and by the definer functions.
grant execute on function private.wa_upload_business(text) to kitabo_definer;
grant execute on function
  private.wa_upload_business(text),
  private.wa_link_by_inbound(uuid),
  private.wa_link_insert(uuid, uuid, text, boolean),
  private.wa_source_link(uuid),
  private.wa_source_finish(uuid, uuid, text, boolean),
  private.wa_onboarding_activate(text),
  private.wa_password_ask(uuid, uuid),
  private.wa_password_get(text),
  private.wa_password_try(text, uuid),
  private.wa_password_clear(text, uuid),
  private.wa_summary_claim(uuid, interval),
  private.wa_summary_done(uuid),
  private.source_create(uuid, uuid, text, public.source_kind, text, bigint, text, text),
  private.source_move(uuid, uuid, public.source_status, public.source_status, text),
  private.books_ref(jsonb, text),
  private.books_write_batch(uuid, uuid, jsonb, date),
  public.source_create(uuid, uuid, text, public.source_kind, text, bigint, text, text),
  public.source_move(uuid, uuid, public.source_status, public.source_status, text),
  public.books_write_batch(uuid, uuid, jsonb, date),
  public.wa_source_link(uuid),
  public.wa_source_finish(uuid, uuid, text, boolean),
  public.wa_onboarding_activate(text),
  public.wa_password_ask(uuid, uuid),
  public.wa_password_get(text),
  public.wa_password_try(text, uuid),
  public.wa_password_clear(text, uuid),
  public.wa_summary_claim(uuid, interval),
  public.wa_summary_done(uuid)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B19)
alter function private.wa_upload_business(text) owner to kitabo_definer;
alter function private.wa_link_by_inbound(uuid) owner to kitabo_definer;
alter function private.wa_link_insert(uuid, uuid, text, boolean) owner to kitabo_definer;
alter function private.wa_source_link(uuid) owner to kitabo_definer;
alter function private.wa_source_finish(uuid, uuid, text, boolean) owner to kitabo_definer;
alter function private.wa_onboarding_activate(text) owner to kitabo_definer;
alter function private.wa_password_ask(uuid, uuid) owner to kitabo_definer;
alter function private.wa_password_get(text) owner to kitabo_definer;
alter function private.wa_password_try(text, uuid) owner to kitabo_definer;
alter function private.wa_password_clear(text, uuid) owner to kitabo_definer;
alter function private.wa_summary_claim(uuid, interval) owner to kitabo_definer;
alter function private.wa_summary_done(uuid) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
