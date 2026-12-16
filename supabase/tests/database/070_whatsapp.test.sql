-- B18 · WhatsApp messaging tables and functions (ADR-0018, SEC-02, SEC-26, invariants 1, 8).
begin;
\ir ../helpers/auth.psql

select plan(34);

-- Fence: 3 tables × RLS on, no policies, no privileges for the 3 API roles, not in public.
select ok(not exists (
  select 1 from (values ('private.wa_contacts'), ('private.inbound_messages'), ('private.outbound_messages')) t(name)
   where not (select relrowsecurity from pg_class where oid = t.name::regclass)
), 'RLS is on for all three messaging tables');
select is((select count(*)::int from pg_policy where polrelid in
  ('private.wa_contacts'::regclass, 'private.inbound_messages'::regclass, 'private.outbound_messages'::regclass)), 0,
  'the messaging tables have no policies (deny-all)');
select ok(not exists (
  select 1 from (values ('private.wa_contacts'), ('private.inbound_messages'), ('private.outbound_messages')) t(name),
                (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
   where has_table_privilege(r.role, t.name, p.priv)
), 'anon, authenticated and service_role have no privilege on any messaging table');
select ok(not exists (select 1 from information_schema.tables where table_schema = 'public'
   and table_name in ('wa_contacts', 'inbound_messages', 'outbound_messages')),
  'no messaging table in the exposed public schema');

-- Functions: private definers fenced; public wrappers invoker; only service_role may execute.
select ok(not exists (
  select 1 from pg_proc where pronamespace = 'private'::regnamespace and proname like 'wa\_%'
     and not (proconfig @> array['search_path=""'] and pg_get_userbyid(proowner) = 'kitabo_definer')
), 'every private.wa_* sets search_path = '''' and is owned by kitabo_definer');
select is((select count(*)::int from pg_proc where pronamespace = 'private'::regnamespace and prosecdef
             and proname in ('wa_store_batch', 'wa_window_open', 'wa_outbound_begin', 'wa_outbound_finish')), 4,
  'four private.wa_* are SECURITY DEFINER');
select ok(not exists (
  select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like 'wa\_%'
     and (prosecdef or not proconfig @> array['search_path=""'])
), 'every public.wa_* is SECURITY INVOKER with search_path = ''''');
select ok(not exists (
  select 1 from pg_proc p, (values ('anon'), ('authenticated')) r(role)
   where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'wa\_%'
     and has_function_privilege(r.role, p.oid, 'execute')
), 'anon and authenticated can execute no wa_* function');
select ok(has_function_privilege('service_role', 'public.wa_store_batch(jsonb)', 'execute'), 'service_role can execute public.wa_store_batch');

-- authenticated can't reach the tables or the functions.
select tests.authenticate_as(tests.create_user('wa@example.test'));
select throws_ok($$ select * from private.inbound_messages $$, '42501', null, 'authenticated cannot read inbound_messages');
select throws_ok($$ select public.wa_store_batch('{}') $$, '42501', null, 'authenticated cannot call wa_store_batch');
reset role;

-- Behaviour, as the system client.
set local role service_role;

\set batch '{"contacts":[{"wa_user_id":"UG.abc123","phone_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","phone_masked":"2567XXXXX123"}],"messages":[{"wa_message_id":"wamid.ONE","wa_user_id":"UG.abc123","phone_number_id":"1234567890","type":"text","sent_at":"2026-12-16T08:00:00Z","payload":{"text":{"body":"hi"}},"business_id":"00000000-0000-0000-0000-000000000001"}]}'

select is(public.wa_store_batch(:'batch'::jsonb) ->> 'inserted', '1', 'first delivery inserts 1 message');
select is(public.wa_store_batch(:'batch'::jsonb) ->> 'duplicate', '1', 'the same delivery again is a duplicate');
reset role;
select is((select count(*)::int from private.inbound_messages where wa_message_id = 'wamid.ONE'), 1, 'one inbound row after two deliveries');
select is((select count(*)::int from pgmq.q_ingest where message ->> 'type' = 'wa.ingest'), 1, 'one wa.ingest job after two deliveries');
select is((select message -> 'payload' ->> 'inbound_id' from pgmq.q_ingest where message ->> 'type' = 'wa.ingest'),
  (select id::text from private.inbound_messages where wa_message_id = 'wamid.ONE'), 'the job carries the inbound id only');
select ok(not exists (select 1 from private.inbound_messages where payload_redacted ? 'business_id'),
  'a payload business_id is not stored as a column or key (SEC-26)');
select is((select phone_hash from private.wa_contacts where wa_user_id = 'UG.abc123'), repeat('a', 64), 'the contact keeps the phone hash');
select ok((select last_inbound_at is not null from private.wa_contacts where wa_user_id = 'UG.abc123'), 'the message opens the window');

-- A phone digit string, or junk, is not a BSUID.
set local role service_role;
select throws_ok($$ select public.wa_store_batch('{"messages":[{"wa_message_id":"wamid.X","wa_user_id":"256712345123","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:00:00Z"}]}') $$,
  '22023', null, 'a phone number as wa_user_id is refused');
select throws_ok($$ select public.wa_store_batch('[]') $$, '22023', null, 'a non-object batch is refused');
reset role;
select throws_ok($$ insert into private.wa_contacts (wa_user_id) values ('+256712345123') $$, '23514', null,
  'the table check refuses a phone as wa_user_id');

-- The window and the send steps.
update private.wa_contacts set last_inbound_at = now() - interval '1 hour' where wa_user_id = 'UG.abc123';
insert into private.wa_contacts (wa_user_id, last_inbound_at) values ('UG.closed', now() - interval '25 hours');
set local role service_role;
select ok(public.wa_window_open('UG.abc123'), 'a message 1 hour ago keeps the window open');
select is((select action from public.wa_outbound_begin('key-closed-1', 'UG.closed', 10)), 'outside_window', 'a closed window gives outside_window');
select is((select action from public.wa_outbound_begin('key-send-0001', 'UG.abc123', 10)), 'send', 'an open window gives send');
select ok(public.wa_outbound_finish('key-send-0001', 'wamid.OUT1'), 'finish records the wamid');
select is((select action || ':' || wa_message_id from public.wa_outbound_begin('key-send-0001', 'UG.abc123', 10)), 'already_sent:wamid.OUT1',
  'the same key again is already_sent with the wamid (invariant 8)');
select throws_ok($$ select * from public.wa_outbound_begin('key-send-0002', 'UG.abc123', 5000) $$, '22023', null, 'a body over 4096 is refused');

-- Statuses only move forward (D6).
select is(public.wa_store_batch('{"statuses":[{"wa_message_id":"wamid.OUT1","status":"read","category":"service","pricing_type":"free_customer_service"}]}') ->> 'statuses_applied', '1', 'read is applied');
select is(public.wa_store_batch('{"statuses":[{"wa_message_id":"wamid.OUT1","status":"delivered"}]}') ->> 'statuses_stale', '1', 'a late delivered is stale');
select is(public.wa_store_batch('{"statuses":[{"wa_message_id":"wamid.NOTOURS","status":"sent"}]}') ->> 'statuses_unmatched', '1', 'a status for an unknown wamid is unmatched');
reset role;
select is((select status || '/' || pricing_type from private.outbound_messages where idempotency_key = 'key-send-0001'),
  'read/free_customer_service', 'the row stays read, with the pricing type');

-- A number change re-keys the contact (V82).
set local role service_role;
select lives_ok($$ select public.wa_store_batch('{"user_changes":[{"previous_user_id":"UG.abc123","wa_user_id":"UG.new456"}]}') $$, 'a user change is stored');
reset role;
select is((select previous_user_id || '/' || phone_hash from private.wa_contacts where wa_user_id = 'UG.new456'),
  'UG.abc123/' || repeat('a', 64), 'the new BSUID points back and inherits the phone hash');

select * from finish();
rollback;
