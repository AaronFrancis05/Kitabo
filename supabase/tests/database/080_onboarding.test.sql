-- B19 · WhatsApp onboarding state, transitions and the SEC-03 sweep
-- (flows §8, ADR-0018, SEC-03, SEC-26, invariants 1, 8, 9, 13). Function fences for private.wa_*
-- and public.wa_* (owner, search_path, no anon/authenticated execute) are in 070_whatsapp.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql

select plan(60);

-- ---------------------------------------------------------------- fence
select ok((select relrowsecurity from pg_class where oid = 'private.wa_onboarding'::regclass), 'RLS is on for wa_onboarding');
select is((select count(*)::int from pg_policy where polrelid = 'private.wa_onboarding'::regclass), 0,
  'wa_onboarding has no policies (deny-all)');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
   where has_table_privilege(r.role, 'private.wa_onboarding', p.priv)
), 'anon, authenticated and service_role have no privilege on wa_onboarding');
select ok('wa_templates' = any (enum_range(null::public.consent_kind)::text[]), 'consent_kind has wa_templates (SEC-48)');
select is((select count(*)::int from cron.job where jobname = 'kitabo-wa-drop-unconsented'), 1, 'the SEC-03 sweep is scheduled');
select ok((select has_function_privilege(username, 'private.wa_drop_unconsented()', 'execute')
             from cron.job where jobname = 'kitabo-wa-drop-unconsented'), 'the cron job''s role can run the sweep');
select ok(has_function_privilege('service_role', 'public.wa_onboarding_agree(text, uuid, text, jsonb)', 'execute'),
  'service_role can execute the onboarding wrappers');

-- ---------------------------------------------------------------- fixtures (as the system client)
-- ob1 onboards, ob2 has no phone (D7), ob3 declines, ob4 never answers, ob5 shares ob1's phone hash.
-- Every message carries a business_id that must never be used (SEC-26).
select tests.authenticate_service();
select public.wa_store_batch($j${
  "contacts":[
    {"wa_user_id":"UG.ob1","phone_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","phone_masked":"2567XXXXX111"},
    {"wa_user_id":"UG.ob2"},
    {"wa_user_id":"UG.ob3","phone_hash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","phone_masked":"2567XXXXX333"},
    {"wa_user_id":"UG.ob4","phone_hash":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","phone_masked":"2567XXXXX444"},
    {"wa_user_id":"UG.ob5","phone_hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","phone_masked":"2567XXXXX111"}],
  "messages":[
    {"wa_message_id":"wamid.OB1","wa_user_id":"UG.ob1","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:00:00Z","payload":{"text":{"body":"hi"}},"business_id":"00000000-0000-0000-0000-000000000001"},
    {"wa_message_id":"wamid.OB2","wa_user_id":"UG.ob1","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:01:00Z","payload":{"text":{"body":"what?"}}},
    {"wa_message_id":"wamid.OB3","wa_user_id":"UG.ob1","phone_number_id":"1","type":"interactive","sent_at":"2026-12-16T08:02:00Z","payload":{"business_id":"00000000-0000-0000-0000-000000000001"}},
    {"wa_message_id":"wamid.OB4","wa_user_id":"UG.ob1","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:03:00Z","payload":{}},
    {"wa_message_id":"wamid.OB5","wa_user_id":"UG.ob1","phone_number_id":"1","type":"interactive","sent_at":"2026-12-16T08:04:00Z","payload":{}},
    {"wa_message_id":"wamid.OB6","wa_user_id":"UG.ob1","phone_number_id":"1","type":"interactive","sent_at":"2026-12-16T08:05:00Z","payload":{}},
    {"wa_message_id":"wamid.OB8","wa_user_id":"UG.ob1","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:06:00Z","payload":{"text":{"body":"kept"}}},
    {"wa_message_id":"wamid.OB21","wa_user_id":"UG.ob2","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:00:00Z","payload":{}},
    {"wa_message_id":"wamid.OB22","wa_user_id":"UG.ob2","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:01:00Z","payload":{}},
    {"wa_message_id":"wamid.OB31","wa_user_id":"UG.ob3","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:00:00Z","payload":{"text":{"body":"secret"}}},
    {"wa_message_id":"wamid.OB32","wa_user_id":"UG.ob3","phone_number_id":"1","type":"image","sent_at":"2026-12-16T08:01:00Z","payload":{"image":{"id":"m1"}}},
    {"wa_message_id":"wamid.OB33","wa_user_id":"UG.ob3","phone_number_id":"1","type":"interactive","sent_at":"2026-12-16T08:02:00Z","payload":{}},
    {"wa_message_id":"wamid.OB41","wa_user_id":"UG.ob4","phone_number_id":"1","type":"image","sent_at":"2026-12-16T08:00:00Z","payload":{"image":{"id":"m2"}}},
    {"wa_message_id":"wamid.OB42","wa_user_id":"UG.ob4","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:01:00Z","payload":{"text":{"body":"fresh"}}},
    {"wa_message_id":"wamid.OB51","wa_user_id":"UG.ob5","phone_number_id":"1","type":"text","sent_at":"2026-12-16T08:00:00Z","payload":{}},
    {"wa_message_id":"wamid.OB52","wa_user_id":"UG.ob5","phone_number_id":"1","type":"interactive","sent_at":"2026-12-16T08:01:00Z","payload":{}}]
}$j$::jsonb);
reset role;
select max(id::text) filter (where wa_message_id = 'wamid.OB1') as m1, max(id::text) filter (where wa_message_id = 'wamid.OB2') as m2,
       max(id::text) filter (where wa_message_id = 'wamid.OB3') as m3, max(id::text) filter (where wa_message_id = 'wamid.OB4') as m4,
       max(id::text) filter (where wa_message_id = 'wamid.OB5') as m5, max(id::text) filter (where wa_message_id = 'wamid.OB6') as m6,
       max(id::text) filter (where wa_message_id = 'wamid.OB8') as m8,
       max(id::text) filter (where wa_message_id = 'wamid.OB21') as m21, max(id::text) filter (where wa_message_id = 'wamid.OB22') as m22,
       max(id::text) filter (where wa_message_id = 'wamid.OB31') as m31, max(id::text) filter (where wa_message_id = 'wamid.OB32') as m32,
       max(id::text) filter (where wa_message_id = 'wamid.OB33') as m33,
       max(id::text) filter (where wa_message_id = 'wamid.OB41') as m41, max(id::text) filter (where wa_message_id = 'wamid.OB42') as m42,
       max(id::text) filter (where wa_message_id = 'wamid.OB51') as m51, max(id::text) filter (where wa_message_id = 'wamid.OB52') as m52
  from private.inbound_messages where wa_user_id like 'UG.ob_' \gset

select tests.authenticate_service();

-- ---------------------------------------------------------------- start and stale transitions (invariant 9)
select is(public.wa_onboarding_start('UG.ob1') ->> 'state', 'new_number', 'start puts a new contact in new_number');
select is(public.wa_onboarding_start('UG.ob1') ->> 'state', 'new_number', 'start again changes nothing');
select is(public.wa_onboarding_agree('UG.ob1', :'m1', '2026-12-draft', tests.category_pack()) ->> 'result', 'stale', 'agree from new_number is stale');
select is(public.wa_onboarding_name('UG.ob1', :'m1', 'Shop') ->> 'result', 'stale', 'name from new_number is stale');
select is(public.wa_onboarding_bank('UG.ob1', :'m1', true) ->> 'result', 'stale', 'bank from new_number is stale');
select is(public.wa_onboarding_get('UG.ob1') ->> 'state', 'new_number', 'stale calls wrote nothing');

-- ---------------------------------------------------------------- greet: apply, replay, stale (invariant 8)
select is(public.wa_onboarding_greet('UG.ob1', :'m1') ->> 'state', 'consent_pending', 'greet moves new_number → consent_pending');
select results_eq(format($$ select r ->> 'result', r ->> 'prev_state' from public.wa_onboarding_greet('UG.ob1', %L) r $$, :'m1'),
  $$ values ('replay', 'new_number') $$, 'greet again for the same message is a replay that says where it came from');
select is(public.wa_onboarding_greet('UG.ob1', :'m2') ->> 'result', 'stale', 'greet for a later message is stale');
select throws_ok(format('select public.wa_onboarding_greet(%L, %L)', 'UG.ob3', :'m1'), '22023', null,
  'a message from another contact cannot move this onboarding');

-- ---------------------------------------------------------------- re-ask and the Auth user id (D3, D4)
select is(public.wa_onboarding_reask('UG.ob1', :'m2', 'consent_pending') ->> 'asks', '1', 're-ask counts');
select is(public.wa_onboarding_get('UG.ob1') ->> 'state', 'consent_pending', 're-ask keeps the state');
select public.wa_onboarding_auth_user('UG.ob1') as uid \gset
select ok(nullif(:'uid', '')::uuid is not null, 'an Auth user id is made in consent_pending');
select is(public.wa_onboarding_auth_user('UG.ob1')::text, :'uid', 'and returned unchanged after');
select is(public.wa_onboarding_auth_user('UG.ob4'), null, 'no Auth user id outside consent_pending');

-- ---------------------------------------------------------------- agree (D6, SEC-26, invariant 13)
reset role;
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', :'uid', 'authenticated', 'authenticated', :'uid' || '@wa.kitabo.invalid', now(), now());
select tests.authenticate_service();
select is(public.wa_onboarding_agree('UG.ob1', :'m3', '2026-12-draft', tests.category_pack()) ->> 'state', 'business_name', 'agree moves to business_name');
select is(public.wa_onboarding_agree('UG.ob1', :'m3', '2026-12-draft', tests.category_pack()) ->> 'result', 'replay', 'agree again for the same message is a replay');
select is(public.wa_onboarding_agree('UG.ob1', :'m4', '2026-12-draft', tests.category_pack()) ->> 'result', 'stale', 'agree for a later message is stale');
select public.wa_onboarding_get('UG.ob1') ->> 'business_id' as biz \gset
reset role;
select is((select count(*)::int from public.memberships where profile_id = :'uid'), 1, 'agree twice → one owner membership');
select is((select role::text from public.memberships where profile_id = :'uid'), 'owner', 'the membership is owner');
-- B20 (s57): the pack's categories are seeded with the business, once (the replay above added none).
select is((select count(*)::int from public.categories where business_id = :'biz' and not is_custom),
          jsonb_array_length(tests.category_pack()), 'agree seeds the pack categories once (invariant 14)');
select ok(not has_function_privilege('authenticated', 'public.business_seed_categories(uuid, jsonb)', 'execute')
          and has_function_privilege('service_role', 'public.business_seed_categories(uuid, jsonb)', 'execute'),
          'only service_role can seed categories for an existing business');
select is((select array_agg(kind::text order by kind::text) from public.consents where business_id = :'biz' and version = '2026-12-draft'),
  array['ai_processing', 'privacy', 'terms', 'wa_templates'], 'agree twice → the 4 consents once');
select is((select phone_masked from public.profiles where id = :'uid'), '2567XXXXX111', 'the profile holds only the mask (and hash)');
select is((select array_agg(action order by id) from public.audit_log where business_id = :'biz'),
  array['business.created', 'membership.created', 'consent.granted'], 'agree is audited as system');
select ok(:'biz' <> '00000000-0000-0000-0000-000000000001'
          and not exists (select 1 from public.businesses where id = '00000000-0000-0000-0000-000000000001'),
  'a business_id in the payload is never used (SEC-26)');

-- ---------------------------------------------------------------- name, wallets, bank
select tests.authenticate_service();
select throws_ok(format('select public.wa_onboarding_name(%L, %L, %L)', 'UG.ob1', :'m4', 'see www.example.com'), '22023', null,
  'a name with a link is refused (D11)');
select is(public.wa_onboarding_name('UG.ob1', :'m4', '  Mama Rose Shop ') ->> 'state', 'wallets', 'name moves to wallets');
select is(public.wa_onboarding_wallets('UG.ob1', :'m5', 'both') ->> 'state', 'wallets_bank', 'wallets moves to wallets_bank');
select is(public.wa_onboarding_bank('UG.ob1', :'m6', false) ->> 'state', 'first_upload', 'bank moves to first_upload');
select is(public.wa_onboarding_bank('UG.ob1', :'m6', false) ->> 'result', 'replay', 'bank again is a replay');
reset role;
select is((select name from public.businesses where id = :'biz'), 'Mama Rose Shop', 'the name is trimmed and saved');
select results_eq(format($$ select kind::text, coalesce(provider::text, '-') from public.accounts where business_id = %L order by 1, 2 $$, :'biz'),
  $$ values ('cash', '-'), ('mobile_money', 'airtel_money'), ('mobile_money', 'mtn_momo') $$,
  'cash + both wallets, no bank, once');
select is((select count(*)::int from public.audit_log where business_id = :'biz' and action = 'account.created'), 3, 'each account is audited');

-- ---------------------------------------------------------------- D7 and phone_taken
select tests.authenticate_service();
select public.wa_onboarding_start('UG.ob2');
select public.wa_onboarding_greet('UG.ob2', :'m21');
select public.wa_onboarding_auth_user('UG.ob2');
select throws_ok(format('select public.wa_onboarding_agree(%L, %L, %L, %L)', 'UG.ob2', :'m22', '2026-12-draft', tests.category_pack()), '22023', null,
  'a contact without a phone cannot agree (D7)');
select public.wa_onboarding_start('UG.ob5');
select public.wa_onboarding_greet('UG.ob5', :'m51');
select public.wa_onboarding_auth_user('UG.ob5');
select throws_ok(format('select public.wa_onboarding_agree(%L, %L, %L, %L)', 'UG.ob5', :'m52', '2026-12-draft', '{}'), '22023', null,
  'a category pack that is not an array is refused');
select throws_ok(format('select public.wa_onboarding_agree(%L, %L, %L, %L)', 'UG.ob5', :'m52', '2026-12-draft', '[]'), '22023', null,
  'an empty category pack is refused');
select is(public.wa_onboarding_agree('UG.ob5', :'m52', '2026-12-draft', tests.category_pack()) ->> 'result', 'phone_taken',
  'a phone hash that already has a profile is refused');
select is(public.wa_onboarding_get('UG.ob5') ->> 'state', 'consent_pending', 'and nothing moved');

-- ---------------------------------------------------------------- decline (flows §8)
select public.wa_onboarding_start('UG.ob3');
select public.wa_onboarding_greet('UG.ob3', :'m31');
select is(public.wa_inbound_set_status(:'m32', 'parked'), true, 'media before consent is parked');
select is(public.wa_onboarding_decline('UG.ob3', :'m33') ->> 'state', 'declined', 'decline moves to declined');
reset role;
select ok(not exists (select 1 from private.inbound_messages where wa_user_id = 'UG.ob3'
                         and payload_redacted <> jsonb_build_object('type', type, 'dropped', true)),
  'decline drops every stored message body from that contact');
select is((select status from private.inbound_messages where id = :'m32'), 'failed', 'the parked media is failed, never read');
select is((select count(*)::int from public.businesses b join public.memberships m on m.business_id = b.id
            join public.profiles p on p.id = m.profile_id where p.phone_hash like 'ccc%'), 0, 'a decline creates no business');

-- ---------------------------------------------------------------- inbound status
select tests.authenticate_service();
select is(public.wa_inbound_set_status(:'m1', 'processed'), true, 'received → processed');
select is(public.wa_inbound_set_status(:'m1', 'parked'), false, 'processed is final');
select throws_ok(format('select public.wa_inbound_set_status(%L, %L)', :'m1', 'received'), '22023', null, 'received is not a target');

-- ---------------------------------------------------------------- SEC-03 sweep: 24 h, unconsented only
reset role;
update private.inbound_messages set received_at = now() - interval '25 hours' where id in (:'m41', :'m8');
update private.inbound_messages set received_at = now() - interval '23 hours' where id = :'m42';
select public.wa_onboarding_start('UG.ob4');
select private.wa_drop_unconsented() as dropped \gset
select is(:'dropped'::int, 1, 'the sweep drops exactly one message');
select is((select payload_redacted || jsonb_build_object('status', status) from private.inbound_messages where id = :'m41'),
  '{"type":"image","dropped":true,"status":"failed"}'::jsonb, 'unconsented media older than 24 h is dropped and failed');
select is((select payload_redacted -> 'text' ->> 'body' from private.inbound_messages where id = :'m42'), 'fresh',
  'a 23-hour-old message is kept');
select is((select payload_redacted -> 'text' ->> 'body' from private.inbound_messages where id = :'m8'), 'kept',
  'an old message from someone who agreed is kept');

-- ---------------------------------------------------------------- RLS: the owner reads, an outsider doesn't (invariant 1)
select tests.authenticate_as(:'uid');
select results_eq(format($$ select (select count(*)::int from public.businesses where id = %1$L),
                                   (select count(*)::int from public.accounts where business_id = %1$L),
                                   (select count(*)::int from public.consents where business_id = %1$L) $$, :'biz'),
  $$ values (1, 3, 4) $$, 'the new owner reads their business, 3 accounts and 4 consents');
reset role;
select tests.create_user('outsider@example.test') as outsider \gset
select tests.authenticate_as(:'outsider');
select results_eq(format($$ select (select count(*)::int from public.businesses where id = %1$L),
                                   (select count(*)::int from public.accounts where business_id = %1$L),
                                   (select count(*)::int from public.consents where business_id = %1$L) $$, :'biz'),
  $$ values (0, 0, 0) $$, 'an outsider reads none of it');
reset role;

select * from finish();
rollback;
