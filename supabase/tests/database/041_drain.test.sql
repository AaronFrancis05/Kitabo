-- B07 · drain nonces, signing, the kick and the cron schedule (SEC-36, ADR-0003, ADR-0015).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/drain-vector.psql

select plan(22);

-- Fence: the nonce table is closed to every API role (ADR-0015).
select ok((select relrowsecurity from pg_class where oid = 'private.drain_nonces'::regclass), 'drain_nonces has RLS on');
select is((select count(*)::int from pg_policy where polrelid = 'private.drain_nonces'::regclass), 0, 'drain_nonces has no policies (deny-all)');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
   where has_table_privilege(r.role, 'private.drain_nonces', p.priv)
), 'anon, authenticated and service_role have no table privilege on drain_nonces');

-- Functions and grants.
select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner) = 'kitabo_definer'
             from pg_proc where oid = 'private.drain_nonce_use(text)'::regprocedure),
  'drain_nonce_use is a fenced definer owned by kitabo_definer');
select ok((select not prosecdef from pg_proc where oid = 'public.drain_nonce_use(text)'::regprocedure), 'public.drain_nonce_use is SECURITY INVOKER');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated')) r(role),
                (values ('private.drain_nonce_use(text)'), ('public.drain_nonce_use(text)'),
                        ('private.drain_sign(bigint,text,text,text)'), ('private.drain_kick()')) f(fn)
   where has_function_privilege(r.role, f.fn, 'execute')
), 'anon and authenticated cannot execute any drain function');
select ok(has_function_privilege('service_role', 'public.drain_nonce_use(text)', 'execute'), 'service_role can execute public.drain_nonce_use');
select ok(not has_function_privilege('service_role', 'private.drain_kick()', 'execute'), 'service_role cannot run drain_kick');
select ok(not has_function_privilege('service_role', 'private.drain_sign(bigint,text,text,text)', 'execute'), 'service_role cannot use drain_sign');

select tests.authenticate_as(tests.create_user('drain@example.test'));
select throws_ok($$ select public.drain_nonce_use(repeat('a', 32)) $$, '42501', null, 'authenticated cannot use a nonce');
reset role;

-- Nonces: first use true, replay false, bad shape refused, old rows purged.
set local role service_role;
select ok(public.drain_nonce_use(repeat('a', 32)), 'a new nonce is accepted');
select ok(not public.drain_nonce_use(repeat('a', 32)), 'the same nonce is refused the second time');
select throws_ok($$ select public.drain_nonce_use('NOT-HEX') $$, '22023', null, 'a malformed nonce raises');
reset role;
insert into private.drain_nonces (nonce, seen_at) values (repeat('b', 32), now() - interval '6 minutes');
set local role service_role;
select ok(public.drain_nonce_use(repeat('c', 32)), 'another nonce is accepted');
reset role;
select ok(not exists (select 1 from private.drain_nonces where nonce = repeat('b', 32)), 'nonces older than 5 minutes are purged');

-- Signing matches the shared vector, which the TS verifier also checks.
select is(private.drain_sign(:drain_ts, :'drain_nonce', :'drain_body', :'drain_secret'), :'drain_sig',
  'drain_sign matches the shared test vector');

-- The kick does nothing without both Vault secrets (D13).
select is((select count(*)::int from vault.secrets where name in ('kitabo_drain_url', 'kitabo_drain_secret')), 0,
  'precondition: no drain secrets in Vault');
select count(*) as before_q from net.http_request_queue \gset
select is(private.drain_kick(), null, 'drain_kick returns null without secrets');
select is((select count(*)::int from net.http_request_queue), :before_q, 'drain_kick queues no HTTP request without secrets');

-- With both secrets it queues one signed POST (rolled back with the test, so pg_net never sends it).
select vault.create_secret('http://127.0.0.1:9/internal/jobs/drain', 'kitabo_drain_url');
select vault.create_secret(:'drain_secret', 'kitabo_drain_secret');
select private.drain_kick() as req \gset
select ok((select url = 'http://127.0.0.1:9/internal/jobs/drain' and method = 'POST' and convert_from(body, 'UTF8') = :'drain_body'
             from net.http_request_queue where id = :req),
  'drain_kick queues a POST of {} to the Vault URL');
select is((select headers ->> 'X-Kitabo-Signature' from net.http_request_queue where id = :req),
          (select private.drain_sign((headers ->> 'X-Kitabo-Timestamp')::bigint, headers ->> 'X-Kitabo-Nonce', :'drain_body', :'drain_secret')
             from net.http_request_queue where id = :req),
  'the queued request carries a valid signature over its own timestamp and nonce');

-- The schedule (every 5 s through the guard since Q44, ADR-0020; asserted in 103).
select is((select count(*)::int from cron.job where jobname = 'kitabo-drain'), 1, 'cron job kitabo-drain is scheduled once');

select * from finish();
rollback;
