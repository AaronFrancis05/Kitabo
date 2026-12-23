-- B23 · web accounts, web setup, Connect WhatsApp, unknown numbers (ADR-0023; SEC-19, SEC-21, SEC-26;
-- invariants 1, 8, 12, 13). ADR-0022's sign-in objects are gone; the code table is invisible to API
-- roles; the functions run for service_role only; setup writes exactly one shop; a code links a number
-- only after the bound sender says Yes; one number ↔ one person by unique keys; disconnect resets;
-- an unknown number gets one reply per 24 h and is purged after 7 days.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();

select plan(97);

-- 32-byte stand-ins for SHA-256 hashes (the API hashes; the database only compares).
create function pg_temp.h(p text) returns bytea language sql immutable
as $$ select decode(md5(p) || md5(p || '.'), 'hex') $$;

-- Results captured as service_role, read back as the test owner.
create temp table _r (k text primary key, v jsonb) on commit drop;
grant select, insert on _r to service_role;
create function pg_temp.r(p text) returns jsonb language sql stable as $$ select v from pg_temp._r where k = p $$;
create function pg_temp.rid(p text) returns uuid language sql stable as $$ select (v ->> 'id')::uuid from pg_temp._r where k = p $$;

-- Web accounts: web1 sets up a shop; web2 will be its staff with no phone; web3 and web4 are bare.
insert into _t select 'web1', tests.create_user('web1@example.test');
insert into _t select 'web2', tests.create_user('web2@example.test');
insert into _t select 'web3', tests.create_user('web3@example.test');
insert into _t select 'web4', tests.create_user('web4@example.test');

-- ================================================================ fence
select ok(to_regclass('private.web_signins') is null, 'ADR-0022: private.web_signins is dropped');
select ok(not exists (select 1 from pg_proc where proname like 'web\_signin%' or proname = 'wa_inbound_finish_signin'),
  'ADR-0022: the sign-in functions are dropped');
select ok(not exists (select 1 from cron.job where jobname = 'kitabo-web-signins-purge'), 'ADR-0022: its purge job is unscheduled');
select ok(not exists (select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                                    (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
                       where has_table_privilege(r.role, 'private.wa_connect_codes', p.priv)),
  'no API role can touch private.wa_connect_codes');
select ok((select relrowsecurity from pg_class where oid = 'private.wa_connect_codes'::regclass), 'RLS is on');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated')) r(role),
                (values ('account_setup(uuid, text, text, text[], jsonb)'), ('wa_connect_start(uuid, uuid, bytea, timestamptz)'),
                        ('wa_connect_claim(bytea, text)'), ('wa_connect_decide(uuid, text, boolean)'),
                        ('wa_connect_status(uuid, uuid)'), ('wa_disconnect(uuid)'), ('wa_unknown_reply_due(text)'),
                        ('wa_inbound_discard(uuid)')) f(sig),
                (values ('public.'), ('private.')) s(sch)
   where has_function_privilege(r.role, s.sch || f.sig, 'execute')),
  'anon and authenticated cannot execute any B23 function');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('private.audit_as_user(uuid, uuid, text, text, text, jsonb)'), ('private.wa_linked_user(text)'),
                        ('private.wa_user_connected(uuid)'), ('private.wa_unknown_purge()')) f(sig)
   where has_function_privilege(r.role, f.sig, 'execute')),
  'no API role runs the helpers or the purge');
select ok(has_function_privilege('postgres', 'private.wa_unknown_purge()', 'execute'), 'postgres (the pg_cron job owner) can run the purge');
select ok((select bool_and(p.prosecdef and p.proowner = 'kitabo_definer'::regrole and coalesce('search_path=""' = any (p.proconfig), false))
             from pg_proc p
            where p.pronamespace = 'private'::regnamespace
              and p.proname in ('audit_as_user', 'wa_linked_user', 'wa_user_connected', 'account_setup', 'wa_connect_start',
                                'wa_connect_claim', 'wa_connect_decide', 'wa_connect_status', 'wa_disconnect',
                                'wa_unknown_reply_due', 'wa_inbound_discard', 'wa_unknown_purge')),
  'the private functions are SECURITY DEFINER, owned by kitabo_definer, with an empty search_path');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and not p.prosecdef
             and p.proname in ('account_setup', 'wa_connect_start', 'wa_connect_claim', 'wa_connect_decide',
                               'wa_connect_status', 'wa_disconnect', 'wa_unknown_reply_due', 'wa_inbound_discard')), 8,
  'the 8 public wrappers exist and are SECURITY INVOKER');
select ok(exists (select 1 from cron.job where jobname = 'kitabo-wa-unknown-purge'), 'the nightly unknown-number purge is scheduled');
select is(tests.attempt_as(actor, 'a', $$ select public.wa_connect_status(gen_random_uuid(), gen_random_uuid()) $$), 'denied',
  actor || ' cannot reach the Connect functions through the Data API')
  from unnest(array['anon', 'a_owner', 'outsider']) as actor;

-- ================================================================ setup
select tests.authenticate_service();
insert into _r values ('setup1', public.account_setup(tests.id('web1'), '2026-12-24', '  Mama Shop ', array['mtn', 'bank'], tests.category_pack()));
insert into _r values ('setup2', public.account_setup(tests.id('web1'), '2026-12-24', 'Other name', array['airtel'], tests.category_pack()));
select throws_ok($$ select public.account_setup(tests.id('web3'), '2026-12-24', 'see www.evil.test', array[]::text[], tests.category_pack()) $$,
  '22023', null, 'a shop name holding a link is refused');
select throws_ok($$ select public.account_setup(tests.id('web3'), '2026-12-24', 'Shop', array['mpesa'], tests.category_pack()) $$,
  '22023', null, 'a wallet outside mtn, airtel, bank is refused');
select throws_ok($$ select public.account_setup(tests.id('web3'), 'V 1!', 'Shop', array[]::text[], tests.category_pack()) $$,
  '22023', null, 'a malformed consent version is refused');
reset role;
insert into _t select 'biz_w', (pg_temp.r('setup1') ->> 'business_id')::uuid;

select is(pg_temp.r('setup1') ->> 'result', 'ok', 'setup: ok');
select is(pg_temp.r('setup2'), jsonb_build_object('result', 'already_set_up', 'business_id', tests.id('biz_w')),
  'invariant 8: a second setup gives already_set_up and the same shop');
select ok((select phone_hash is null and phone_masked is null from public.profiles where id = tests.id('web1')),
  'setup made the profile with no phone');
select is((select name from public.businesses where id = tests.id('biz_w')), 'Mama Shop', 'the shop has the trimmed name');
select is((select count(*)::int from public.memberships where profile_id = tests.id('web1')), 1,
  'exactly one membership for the person after two calls');
select ok((select role = 'owner' from public.memberships where profile_id = tests.id('web1') and business_id = tests.id('biz_w')),
  'the person owns the shop');
select is((select array_agg(kind::text order by kind::text) from public.consents
            where profile_id = tests.id('web1') and version = '2026-12-24'),
  array['ai_processing', 'privacy', 'terms', 'wa_templates'], 'four consents at the given version');
select is((select array_agg(kind::text || ':' || coalesce(provider::text, '-') order by kind::text, provider::text)
             from public.accounts where business_id = tests.id('biz_w')),
  array['bank:-', 'cash:-', 'mobile_money:mtn_momo'], 'cash plus the chosen wallets, nothing else');
select is((select count(*)::int from public.categories where business_id = tests.id('biz_w')), 3,
  'the category pack is seeded with the shop');
select is((select array_agg(action || 'x' || n order by action) from (
             select action, count(*)::text as n from public.audit_log
              where business_id = tests.id('biz_w') group by action) a),
  array['account.createdx3', 'business.createdx1', 'consent.grantedx1', 'membership.createdx1'],
  'invariant 13: audit rows for the shop, the membership, the consents and each account');
select ok((select bool_and(actor_kind = 'user' and actor_id = tests.id('web1')) from public.audit_log
            where business_id = tests.id('biz_w')),
  'every setup audit row names the person as the actor');

-- ================================================================ start
-- web2: staff of web1's shop with no phone (the test owner writes the fixture).
insert into public.profiles (id) values (tests.id('web2'));
insert into public.memberships (business_id, profile_id, role) values (tests.id('biz_w'), tests.id('web2'), 'staff');

select tests.authenticate_service();
select is(public.wa_connect_start(tests.id('outsider'), tests.id('biz_a'), pg_temp.h('x0'), now() + interval '10 minutes'),
  '{"result": "not_member"}'::jsonb, 'SEC-21: a non-member cannot start');
select is(public.wa_connect_start(tests.id('a_accountant'), tests.id('biz_a'), pg_temp.h('x0'), now() + interval '10 minutes'),
  '{"result": "not_member"}'::jsonb, 'an accountant cannot start (owner or staff only)');
select is(public.wa_connect_start(tests.id('web1'), tests.id('biz_a'), pg_temp.h('x0'), now() + interval '10 minutes'),
  '{"result": "not_member"}'::jsonb, 'nobody starts for a shop that is not theirs');
select is(public.wa_connect_start(tests.id('a_owner'), tests.id('biz_a'), pg_temp.h('x0'), now() + interval '10 minutes'),
  '{"result": "already_connected"}'::jsonb, 'a person with a number already cannot start');
insert into _r values ('c1', public.wa_connect_start(tests.id('web1'), tests.id('biz_w'), pg_temp.h('c1'), now() + interval '10 minutes'));
insert into _r values ('c2', public.wa_connect_start(tests.id('web1'), tests.id('biz_w'), pg_temp.h('c2'), now() + interval '10 minutes'));
select is(public.wa_connect_start(tests.id('web2'), tests.id('biz_w'), pg_temp.h('c2'), now() + interval '10 minutes'),
  '{"result": "code_taken"}'::jsonb, 'a code hash already in use gives code_taken (the API draws again)');
select throws_ok($$ select public.wa_connect_start(tests.id('web1'), tests.id('biz_w'), pg_temp.h('cx'), now() - interval '1 second') $$,
  '22023', null, 'an expiry in the past is refused');
select throws_ok($$ select public.wa_connect_start(tests.id('web1'), tests.id('biz_w'), pg_temp.h('cx'), now() + interval '1 hour') $$,
  '22023', null, 'an expiry beyond 15 minutes is refused');
select is(public.wa_connect_status(pg_temp.rid('c2'), tests.id('web1')), 'waiting', 'status: waiting');
select is(public.wa_connect_status(pg_temp.rid('c2'), tests.id('web2')), 'expired', 'another person''s code reads as expired');
reset role;

select ok(pg_temp.r('c1') ->> 'result' = 'ok' and pg_temp.r('c2') ->> 'result' = 'ok', 'staff-or-owner with no number starts');
select is((select status from private.wa_connect_codes where id = pg_temp.rid('c1')), 'void', 'a newer code voids the older one');
select ok((select status = 'pending' and wa_user_id is null and business_id = tests.id('biz_w')
             from private.wa_connect_codes where id = pg_temp.rid('c2')), 'the new code is pending, unbound, for the shop');
select throws_ok($$ insert into private.wa_connect_codes (code_hash, user_id, business_id, expires_at)
                    values (pg_temp.h('dup'), tests.id('web1'), tests.id('biz_w'), now() + interval '5 minutes') $$,
  '23505', null, 'one open code per person (unique index)');
select throws_ok($$ insert into private.wa_connect_codes (code_hash, user_id, business_id, expires_at)
                    values ('\x0102'::bytea, tests.id('web3'), tests.id('biz_w'), now() + interval '5 minutes') $$,
  '23514', null, 'only 32-byte hashes are stored');

-- ================================================================ claim and decide
insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked) values
  ('UG.w1', repeat('a', 64), '2567XXXXX321'),
  ('UG.w2', repeat('b', 64), '2567XXXXX654'),
  ('UG.lk', repeat('c', 64), '2567XXXXX987');
-- UG.lk is a_owner's connected number.
insert into private.wa_onboarding (wa_user_id, state, auth_user_id, profile_id, business_id)
values ('UG.lk', 'active', tests.id('a_owner'), tests.id('a_owner'), tests.id('biz_a'));

select tests.authenticate_service();
select is(public.wa_connect_claim(pg_temp.h('nope'), 'UG.w1') ->> 'result', 'invalid', 'an unknown code is invalid');
select is(public.wa_connect_claim(pg_temp.h('c1'), 'UG.w1') ->> 'result', 'invalid', 'a void code is invalid');
select is(public.wa_connect_claim(pg_temp.h('c2'), 'UG.lk') ->> 'result', 'already_other',
  'a number connected to someone else gives already_other');
select is(public.wa_connect_claim(pg_temp.h('c2'), 'UG.w1'),
  jsonb_build_object('result', 'confirm', 'id', pg_temp.rid('c2'), 'user_id', tests.id('web1'), 'business_id', tests.id('biz_w')),
  'a free number claims a pending code: confirm, with the person and shop from the code row');
select is(public.wa_connect_claim(pg_temp.h('c2'), 'UG.w1') ->> 'result', 'confirm', 'invariant 8: the same sender again gets confirm');
select is(public.wa_connect_claim(pg_temp.h('c2'), 'UG.w2') ->> 'result', 'invalid', 'SEC-19: another sender cannot take a bound code');
select is(public.wa_connect_status(pg_temp.rid('c2'), tests.id('web1')), 'confirming', 'status: confirming');
select is(public.wa_connect_decide(pg_temp.rid('c2'), 'UG.w2', true) ->> 'result', 'invalid',
  'SEC-19: a Yes from another sender is invalid');
select is(public.wa_connect_decide(pg_temp.rid('c2'), 'UG.w1', true),
  jsonb_build_object('result', 'connected', 'business_id', tests.id('biz_w')), 'the bound sender says Yes: connected');
select is(public.wa_connect_decide(pg_temp.rid('c2'), 'UG.w1', true) ->> 'result', 'connected', 'invariant 8: the same Yes again: connected');
select is(public.wa_connect_decide(pg_temp.rid('c2'), 'UG.w1', false) ->> 'result', 'invalid', 'a No after a Yes is invalid');
select is(public.wa_connect_status(pg_temp.rid('c2'), tests.id('web1')), 'connected', 'status: connected');
select is(public.wa_connect_claim(pg_temp.h('c2'), 'UG.w1') ->> 'result', 'invalid', 'a used code is invalid');
select is(public.wa_connect_start(tests.id('web1'), tests.id('biz_w'), pg_temp.h('c9'), now() + interval '10 minutes'),
  '{"result": "already_connected"}'::jsonb, 'a connected person cannot start another code');
reset role;
-- A pending code of web1's (fixture: start refuses a connected person) sent from web1's own number.
insert into private.wa_connect_codes (code_hash, user_id, business_id, expires_at)
values (pg_temp.h('csame'), tests.id('web1'), tests.id('biz_w'), now() + interval '5 minutes');
select tests.authenticate_service();
select is(public.wa_connect_claim(pg_temp.h('csame'), 'UG.w1') ->> 'result', 'already_same',
  'a code from the person''s own connected number: already_same');
reset role;

select ok((select phone_hash = repeat('a', 64) and phone_masked = '2567XXXXX321' from public.profiles where id = tests.id('web1')),
  'Yes copied the contact''s phone hash and mask onto the profile');
select ok((select state = 'first_upload' and profile_id = tests.id('web1') and auth_user_id = tests.id('web1')
                  and business_id = tests.id('biz_w') from private.wa_onboarding where wa_user_id = 'UG.w1'),
  'the link row is at first_upload for the person and the shop');
select ok((select count(*) = 1 and bool_and(actor_kind = 'user' and actor_id = tests.id('web1') and after = '{"phone_masked": "2567XXXXX321"}')
             from public.audit_log where action = 'whatsapp.connected' and business_id = tests.id('biz_w')),
  'invariant 13: one whatsapp.connected audit row, masked phone only');
select throws_ok($$ insert into private.wa_onboarding (wa_user_id, state, auth_user_id, profile_id, business_id)
                    values ('UG.w2', 'first_upload', tests.id('web1'), tests.id('web1'), tests.id('biz_w')) $$,
  '23505', null, 'one number per person: a second link row for the same person is refused');
select throws_ok($$ update public.profiles set phone_hash = repeat('a', 64), phone_masked = '2567XXXXX321' where id = tests.id('web2') $$,
  '23505', null, 'one person per number: a second profile with the same phone hash is refused');

-- web2 (staff) starts, gets refused by an expired code and a taken number, then says No.
-- Fixtures: an expired pending code (web3) and an expired confirming code bound to UG.w2 (web4).
insert into private.wa_connect_codes (code_hash, user_id, business_id, expires_at, created_at)
values (pg_temp.h('cexp'), tests.id('web3'), tests.id('biz_w'), now() - interval '1 second', now() - interval '11 minutes');
insert into private.wa_connect_codes (code_hash, user_id, business_id, wa_user_id, status, expires_at, created_at)
values (pg_temp.h('cexp2'), tests.id('web4'), tests.id('biz_w'), 'UG.w2', 'confirming', now() - interval '1 second', now() - interval '11 minutes');
insert into _r select 'cexp2', jsonb_build_object('id', id) from private.wa_connect_codes where code_hash = pg_temp.h('cexp2');
select tests.authenticate_service();
insert into _r values ('c3', public.wa_connect_start(tests.id('web2'), tests.id('biz_w'), pg_temp.h('c3'), now() + interval '10 minutes'));
select is(public.wa_connect_claim(pg_temp.h('cexp'), 'UG.w2') ->> 'result', 'invalid', 'an expired code is invalid');
select is(public.wa_connect_decide(null, 'UG.w2', true) ->> 'result', 'invalid',
  'a missing id is invalid');
select is(public.wa_connect_claim(pg_temp.h('c3'), 'UG.w1') ->> 'result', 'already_other',
  'web1''s number cannot be claimed for web2');
select is(public.wa_connect_claim(pg_temp.h('c3'), 'UG.w2') ->> 'result', 'confirm', 'web2 claims with a free number');
select is(public.wa_connect_decide(pg_temp.rid('c3'), 'UG.w2', false) ->> 'result', 'declined', 'No: declined');
select is(public.wa_connect_decide(pg_temp.rid('c3'), 'UG.w2', false) ->> 'result', 'declined', 'invariant 8: the same No again: declined');
select is(public.wa_connect_decide(pg_temp.rid('c3'), 'UG.w2', true) ->> 'result', 'invalid', 'a Yes after a No is invalid');
select is(public.wa_connect_status(pg_temp.rid('c3'), tests.id('web2')), 'declined', 'status: declined');
reset role;
select ok((select phone_hash is null from public.profiles where id = tests.id('web2'))
          and not exists (select 1 from private.wa_onboarding where wa_user_id = 'UG.w2'),
  'No links nothing');
select tests.authenticate_service();
select is(public.wa_connect_decide(pg_temp.rid('cexp2'), 'UG.w2', true) ->> 'result',
  'invalid', 'a Yes on an expired confirming code is invalid');
reset role;

-- ================================================================ disconnect
-- Uploads whose reply hasn't gone out: one still being read, one whose summary was claimed, and another
-- person's in the same shop, which must stay open.
insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
select 'wamid.cut.' || k, u, '100', 'text', now(), '{}' from (values ('1', 'UG.w1'), ('2', 'UG.w1'), ('3', 'UG.w2')) v(k, u);
create temp table _cut on commit drop as
  select i.id as inbound_id, i.wa_user_id, right(i.wa_message_id, 1) as k, gen_random_uuid() as source_id
    from private.inbound_messages as i where i.wa_message_id like 'wamid.cut.%';
grant select on _cut to service_role;
insert into public.sources (id, business_id, kind, mime, received_via)
select source_id, tests.id('biz_w'), 'receipt_image', 'image/jpeg', 'whatsapp' from _cut;
insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id, finished_at, summary_claim)
select source_id, tests.id('biz_w'), inbound_id, wa_user_id, case when k <> '1' then now() - interval '5 minutes' end,
       case when k = '2' then gen_random_uuid() end from _cut;
select tests.authenticate_service();
select is(public.wa_source_link((select source_id from _cut where k = '1')) ->> 'wa_user_id', 'UG.w1',
  'while connected, a job reads who sent the upload');
select is(public.wa_disconnect(tests.id('web1')), '{"result": "ok"}'::jsonb, 'disconnect: ok');
select is(public.wa_disconnect(tests.id('web1')), '{"result": "not_connected"}'::jsonb, 'disconnect again: not_connected');
reset role;
select ok((select state = 'new_number' and prev_state = 'first_upload' and auth_user_id is null and profile_id is null
                  and business_id is null from private.wa_onboarding where wa_user_id = 'UG.w1'),
  'the link row is back to new_number with no ids');
select ok((select phone_hash is null and phone_masked is null from public.profiles where id = tests.id('web1')),
  'the profile''s phone is cleared');
select ok((select count(*) = 1 and bool_and(business_id = tests.id('biz_w') and actor_id = tests.id('web1'))
             from public.audit_log where action = 'whatsapp.disconnected' and business_id = tests.id('biz_w')),
  'invariant 13: one whatsapp.disconnected audit row');
select is((select string_agg(c.k || ':' || (l.summarized_at is not null), ',' order by c.k)
             from _cut as c join private.wa_source_links as l on l.source_id = c.source_id), '1:true,2:true,3:false',
  'disconnect closes the number''s open uploads, and only that number''s');
select tests.authenticate_service();
select ok(public.wa_source_link((select source_id from _cut where k = '1')) is null,
  'a job still running finds no one to write to');
select is((select string_agg(i ->> 'wa_user_id', ',') from jsonb_array_elements(
             public.wa_summary_claim(tests.id('biz_w'), interval '0') -> 'items') as i), 'UG.w2',
  'the shop''s next summary leaves the disconnected number out, and its old claim blocks nothing');
reset role;
delete from private.wa_source_links where source_id in (select source_id from _cut);
select tests.authenticate_service();
insert into _r values ('c4', public.wa_connect_start(tests.id('web1'), tests.id('biz_w'), pg_temp.h('c4'), now() + interval '10 minutes'));
select is(public.wa_connect_claim(pg_temp.h('c4'), 'UG.w1') ->> 'result', 'confirm', 'the number is unknown again: it can reconnect');
reset role;
select is(pg_temp.r('c4') ->> 'result', 'ok', 'after disconnect the person can start again');

-- ================================================================ unknown numbers
insert into private.wa_contacts (wa_user_id) values ('UG.u1');
select tests.authenticate_service();
select is(public.wa_unknown_reply_due('UG.u1'), true, 'an unknown number gets the signup link once');
select is(public.wa_unknown_reply_due('UG.u1'), false, 'and not again within 24 h');
select is(public.wa_unknown_reply_due('UG.lk'), false, 'a connected number never gets the signup link');
select throws_ok($$ select public.wa_unknown_reply_due('256700000000') $$, '22023', null, 'a raw phone is not a BSUID');
reset role;
update private.wa_onboarding set signup_link_sent_at = now() - interval '25 hours' where wa_user_id = 'UG.u1';
select tests.authenticate_service();
select is(public.wa_unknown_reply_due('UG.u1'), true, 'after 24 h the link may go again');
reset role;

-- the body of a message that held a code, or came from an unknown number, is dropped
create temp table _in on commit drop as
  with i as (insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
             values ('wamid.cx.1', 'UG.u1', '100', 'text', now(), '{"type":"text","text":{"body":"Connect 7KQ2-M9XA"}}', 'received')
             returning id)
  select id from i;
grant select on _in to service_role;
select tests.authenticate_service();
select is(public.wa_inbound_discard((select id from _in)), true, 'discard drops the text and marks the message processed');
select is(public.wa_inbound_discard((select id from _in)), false, 'a second discard changes nothing');
reset role;
select ok((select status = 'processed' and payload_redacted = '{"type": "text", "dropped": true}'::jsonb
             from private.inbound_messages where id = (select id from _in)),
  'invariant 12: the code is no longer stored');

-- ================================================================ purge
-- UG.old: unknown for 8 days, with messages both ways and a link row → purged.
-- Kept: UG.new (1 day), UG.lk (connected), UG.shop (a reply sent for a shop), UG.mid (mid-Connect).
insert into private.wa_contacts (wa_user_id, first_seen_at) values
  ('UG.old', now() - interval '8 days'), ('UG.new', now() - interval '1 day'),
  ('UG.shop', now() - interval '8 days'), ('UG.mid', now() - interval '8 days');
update private.wa_contacts set first_seen_at = now() - interval '8 days' where wa_user_id in ('UG.lk', 'UG.u1');
insert into private.wa_onboarding (wa_user_id, signup_link_sent_at) values ('UG.old', now() - interval '8 days');
insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
values ('wamid.old.1', 'UG.old', '100', 'text', now() - interval '8 days', '{"type":"text","dropped":true}');
insert into private.outbound_messages (idempotency_key, wa_user_id) values ('test:old:1', 'UG.old');
insert into private.outbound_messages (idempotency_key, wa_user_id, business_id) values ('test:shop:1', 'UG.shop', tests.id('biz_a'));
insert into private.wa_connect_codes (code_hash, user_id, business_id, wa_user_id, status, expires_at)
values (pg_temp.h('cmid'), tests.id('a_staff'), tests.id('biz_a'), 'UG.mid', 'confirming', now() + interval '5 minutes');
-- c1 (void) is two days past its expiry → its row goes.
update private.wa_connect_codes set created_at = now() - interval '3 days', expires_at = now() - interval '2 days'
 where id = pg_temp.rid('c1');

select is(private.wa_unknown_purge(), '{"codes": 1, "contacts": 2}'::jsonb,
  'the purge removes the 2 never-connected numbers older than 7 days (UG.old, UG.u1) and 1 old code');
select ok(not exists (select 1 from private.wa_contacts where wa_user_id in ('UG.old', 'UG.u1'))
          and not exists (select 1 from private.inbound_messages where wa_user_id in ('UG.old', 'UG.u1'))
          and not exists (select 1 from private.outbound_messages where wa_user_id in ('UG.old', 'UG.u1'))
          and not exists (select 1 from private.wa_onboarding where wa_user_id in ('UG.old', 'UG.u1')),
  'nothing about them is left');
select is((select array_agg(wa_user_id order by wa_user_id) from private.wa_contacts
            where wa_user_id in ('UG.new', 'UG.lk', 'UG.shop', 'UG.mid', 'UG.w1', 'UG.w2')),
  array['UG.lk', 'UG.mid', 'UG.new', 'UG.shop', 'UG.w1', 'UG.w2'], 'recent, connected, shop and mid-Connect numbers are kept');
select is((select count(*)::int from private.wa_connect_codes where id = pg_temp.rid('c1')), 0, 'the old code row is gone');
select is(private.wa_unknown_purge(), '{"codes": 0, "contacts": 0}'::jsonb, 'invariant 8: a second purge removes nothing');

-- ================================================================ cascade
delete from auth.users where id = tests.id('web4');
select is((select count(*)::int from private.wa_connect_codes where code_hash = pg_temp.h('cexp2')), 0,
  'deleting the Auth user deletes its code rows');

select * from finish();
rollback;
