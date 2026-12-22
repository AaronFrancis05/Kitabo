-- B23 · web sign-in rows (ADR-0022, SEC-10, SEC-19, SEC-21; invariants 1, 8, 12, 13).
-- The table is invisible to API roles; the functions run for service_role only; a claim wins once,
-- only for a member and an unexpired code; a redeem wins once, only with the starting browser's secret.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(46);

-- 32-byte stand-ins for SHA-256 hashes (the API hashes; the database only compares).
create function pg_temp.h(p text) returns bytea language sql immutable
as $$ select decode(md5(p) || md5(p || '.'), 'hex') $$;

-- ---------------------------------------------------------------- fence
select ok(not exists (select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                                    (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
                       where has_table_privilege(r.role, 'private.web_signins', p.priv)),
  'no API role can touch private.web_signins');
select ok((select relrowsecurity from pg_class where oid = 'private.web_signins'::regclass), 'RLS is on');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated')) r(role),
                (values ('web_signin_start(bytea, bytea, timestamptz)'), ('web_signin_claim(bytea, uuid, bytea, timestamptz)'),
                        ('web_signin_status(uuid, bytea)'), ('web_signin_redeem(bytea, bytea)')) f(sig),
                (values ('public.'), ('private.')) s(sch)
   where has_function_privilege(r.role, s.sch || f.sig, 'execute')),
  'anon and authenticated cannot execute any sign-in function');
select ok(not has_function_privilege('service_role', 'private.web_signins_purge()', 'execute')
          and not has_function_privilege('authenticated', 'private.web_signins_purge()', 'execute'),
  'no API role runs the purge');
select ok(has_function_privilege('postgres', 'private.web_signins_purge()', 'execute'), 'postgres (the pg_cron job owner) can run the purge');
select ok((select bool_and(p.prosecdef and p.proowner = 'kitabo_definer'::regrole and coalesce('search_path=""' = any (p.proconfig), false))
             from pg_proc p
            where p.oid in ('private.web_signin_start(bytea, bytea, timestamptz)'::regprocedure,
                            'private.web_signin_claim(bytea, uuid, bytea, timestamptz)'::regprocedure,
                            'private.web_signin_status(uuid, bytea)'::regprocedure,
                            'private.web_signin_redeem(bytea, bytea)'::regprocedure,
                            'private.web_signins_purge()'::regprocedure)),
  'the private functions are SECURITY DEFINER, owned by kitabo_definer, with an empty search_path');
select ok(not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                        and p.proname like 'web\_signin\_%' and p.prosecdef),
  'the public wrappers are SECURITY INVOKER');
select is(tests.attempt_as(actor, 'a', $$ select public.web_signin_start('\x00'::bytea, '\x00'::bytea, now()) $$), 'denied',
  actor || ' cannot start a sign-in through the Data API role')
  from unnest(array['anon', 'a_owner', 'outsider']) as actor;
select ok(exists (select 1 from cron.job where jobname = 'kitabo-web-signins-purge'), 'the nightly purge is scheduled');
select ok(has_function_privilege('service_role', 'public.rate_limit_hit(text, integer, integer)', 'execute')
          and has_function_privilege('service_role', 'private.rate_limit_hit(text, integer, integer)', 'execute')
          and not has_function_privilege('anon', 'public.rate_limit_hit(text, integer, integer)', 'execute'),
  'service_role can count pre-auth hits; anon still cannot');

-- ---------------------------------------------------------------- start (as service_role)
select tests.authenticate_service();
create temp table _s on commit drop as
  select public.web_signin_start(pg_temp.h('code1'), pg_temp.h('sec1'), now() + interval '10 minutes') as id;
grant select on _s to service_role;
select isnt((select id from _s), null, 'start returns an id');
select is(public.web_signin_start(pg_temp.h('code1'), pg_temp.h('sec9'), now() + interval '10 minutes'), null,
  'a code hash already in use gives null (the API draws again)');
select throws_ok($$ select public.web_signin_start(pg_temp.h('c-old'), pg_temp.h('s'), now() - interval '1 second') $$,
  '22023', null, 'an expiry in the past is refused');
select throws_ok($$ select public.web_signin_start(pg_temp.h('c-far'), pg_temp.h('s'), now() + interval '1 hour') $$,
  '22023', null, 'an expiry beyond 15 minutes is refused');
select is(public.web_signin_status((select id from _s), pg_temp.h('sec1')), 'waiting', 'status: waiting');
select is(public.web_signin_status((select id from _s), pg_temp.h('wrong')), 'expired', 'a wrong secret reads as expired');
reset role;

select ok((select status = 'pending' and user_id is null and link_hash is null
             from private.web_signins where id = (select id from _s)), 'the row is pending with no user or link');
select is((select count(*)::int from private.web_signins where octet_length(code_hash) <> 32 or octet_length(secret_hash) <> 32), 0,
  'only 32-byte hashes are stored');
select throws_ok($$ insert into private.web_signins (code_hash, secret_hash, code_expires_at) values ('\x0102'::bytea, '\x0102'::bytea, now()) $$,
  '23514', null, 'a value that is not a 32-byte hash is refused');

-- ---------------------------------------------------------------- claim
set local role service_role;
select is(public.web_signin_claim(pg_temp.h('code1'), tests.id('outsider'), pg_temp.h('link0'), now() + interval '5 minutes'), false,
  'SEC-21: a user with no membership cannot claim');
select is(public.web_signin_claim(pg_temp.h('nope'), tests.id('a_staff'), pg_temp.h('link0'), now() + interval '5 minutes'), false,
  'an unknown code cannot be claimed');
select is(public.web_signin_claim(pg_temp.h('code1'), tests.id('a_staff'), pg_temp.h('link1'), now() + interval '5 minutes'), true,
  'a member claims a pending code');
select is(public.web_signin_claim(pg_temp.h('code1'), tests.id('b_owner'), pg_temp.h('link2'), now() + interval '5 minutes'), false,
  'a second claim of the same code loses (first wins)');
select is(public.web_signin_claim(pg_temp.h('code1'), tests.id('a_staff'), pg_temp.h('link1'), now() + interval '9 minutes'), true,
  'invariant 8: the same claim again (same user and link hash) is true');
select is(public.web_signin_claim(pg_temp.h('code1'), tests.id('a_staff'), pg_temp.h('link9'), now() + interval '5 minutes'), false,
  'the same user with another link hash (another message) loses');
select is(public.web_signin_status((select id from _s), pg_temp.h('sec1')), 'link_sent', 'status: link_sent');
select throws_ok($$ select public.web_signin_claim(pg_temp.h('code1'), tests.id('a_staff'), pg_temp.h('l'), now() + interval '1 hour') $$,
  '22023', null, 'a link expiry beyond 10 minutes is refused');
reset role;
select is((select user_id from private.web_signins where id = (select id from _s)), tests.id('a_staff'), 'the claim recorded the claiming user');

-- an expired code (fixture written as the test superuser)
insert into private.web_signins (code_hash, secret_hash, code_expires_at, created_at)
values (pg_temp.h('code-exp'), pg_temp.h('sec-exp'), now() - interval '1 second', now() - interval '11 minutes');
set local role service_role;
select is(public.web_signin_claim(pg_temp.h('code-exp'), tests.id('a_owner'), pg_temp.h('link3'), now() + interval '5 minutes'), false,
  'an expired code cannot be claimed');
reset role;

-- ---------------------------------------------------------------- redeem
create temp table _audit0 on commit drop as select count(*)::int as n from public.audit_log where action = 'auth.web_signin';
set local role service_role;
select is(public.web_signin_redeem(pg_temp.h('link1'), pg_temp.h('other-browser')) ->> 'outcome', 'other_device',
  'SEC-19: the right link with another browser''s secret gives other_device');
select is(public.web_signin_redeem(pg_temp.h('link1'), pg_temp.h('sec1')),
  jsonb_build_object('outcome', 'ok', 'user_id', tests.id('a_staff')),
  'the starting browser redeems once, and gets the claimed user');
select is(public.web_signin_redeem(pg_temp.h('link1'), pg_temp.h('sec1')) ->> 'outcome', 'invalid', 'a second redeem is invalid');
select is(public.web_signin_redeem(pg_temp.h('link1'), pg_temp.h('other-browser')) ->> 'outcome', 'invalid',
  'a used link is invalid for any browser');
select is(public.web_signin_redeem(pg_temp.h('nope'), pg_temp.h('sec1')) ->> 'outcome', 'invalid', 'an unknown link is invalid');
select is(public.web_signin_status((select id from _s), pg_temp.h('sec1')), 'expired', 'status after redeem: expired');
reset role;
select is((select count(*)::int from public.audit_log where action = 'auth.web_signin') - (select n from _audit0), 1,
  'invariant 13: one audit row for the one redeem (a_staff belongs to one business)');
select ok((select business_id = tests.id('biz_a') and actor_id = tests.id('a_staff') and actor_kind = 'user'
                  and after = '{"method": "whatsapp_link"}'::jsonb
             from public.audit_log where action = 'auth.web_signin' order by id desc limit 1),
  'the audit row names the business and the user, and carries no secret');

-- an expired link
insert into private.web_signins (code_hash, secret_hash, code_expires_at, user_id, link_hash, link_expires_at, status)
values (pg_temp.h('code-l'), pg_temp.h('sec-l'), now() + interval '5 minutes', tests.id('a_owner'),
        pg_temp.h('link-exp'), now() - interval '1 second', 'linked');
set local role service_role;
select is(public.web_signin_redeem(pg_temp.h('link-exp'), pg_temp.h('sec-l')) ->> 'outcome', 'invalid', 'an expired link is invalid');
reset role;

-- ---------------------------------------------------------------- the member's message loses its body
insert into private.wa_contacts (wa_user_id) values ('UG.si1');
create temp table _in on commit drop as
  with i as (insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
             values ('wamid.si.1', 'UG.si1', '100', 'text', now(), '{"type":"text","text":{"body":"Kitabo sign-in code 7KQ2-M9XA"}}', 'received')
             returning id)
  select id from i;
grant select on _in to service_role;
select ok(not has_function_privilege('authenticated', 'public.wa_inbound_finish_signin(uuid)', 'execute'), 'authenticated cannot drop message bodies');
set local role service_role;
select is(public.wa_inbound_finish_signin((select id from _in)), true, 'finish drops the body and marks the message processed');
select is(public.wa_inbound_finish_signin((select id from _in)), false, 'a second finish changes nothing');
reset role;
select ok((select status = 'processed' and payload_redacted = '{"type": "text", "dropped": true}'::jsonb
             from private.inbound_messages where id = (select id from _in)),
  'invariant 12: the code is no longer stored');

-- ---------------------------------------------------------------- cascade and purge
create temp table _gone on commit drop as select tests.create_user('gone@example.test') as id;
insert into private.web_signins (code_hash, secret_hash, code_expires_at, user_id, link_hash, link_expires_at, status)
values (pg_temp.h('code-g'), pg_temp.h('sec-g'), now() + interval '5 minutes', (select id from _gone),
        pg_temp.h('link-g'), now() + interval '5 minutes', 'linked');
delete from auth.users where id = (select id from _gone);
select is((select count(*)::int from private.web_signins where link_hash = pg_temp.h('link-g')), 0,
  'deleting the Auth user deletes its sign-in rows');
update private.web_signins set created_at = now() - interval '25 hours' where code_hash = pg_temp.h('code-exp');
select is(private.web_signins_purge(), 1, 'the purge removes rows older than a day');

select * from finish();
rollback;
