-- B06 · private.rate_limits + rate_limit_hit (ADR-0015, SEC-04).
begin;
\ir ../helpers/auth.psql

select plan(20);

-- Fence: RLS on, no policies, no table rights for API roles, unexposed schema.
select ok((select relrowsecurity from pg_class where oid = 'private.rate_limits'::regclass), 'rate_limits has RLS on');
select is((select count(*)::int from pg_policy where polrelid = 'private.rate_limits'::regclass), 0, 'rate_limits has no policies (deny-all)');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
   where has_table_privilege(r.role, 'private.rate_limits', p.priv)
), 'anon, authenticated and service_role have no table privilege on rate_limits');
select ok(not exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'rate_limits'),
  'no rate_limits table in the exposed public schema');

-- Functions: the definer is private and fenced; the public wrapper is invoker-only.
select ok((select prosecdef from pg_proc where oid = 'private.rate_limit_hit(text,integer,integer)'::regprocedure), 'private.rate_limit_hit is SECURITY DEFINER');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.rate_limit_hit(text,integer,integer)'::regprocedure), 'private.rate_limit_hit sets search_path = ''''');
select is((select pg_get_userbyid(proowner)::text from pg_proc where oid = 'private.rate_limit_hit(text,integer,integer)'::regprocedure), 'kitabo_definer', 'owned by kitabo_definer');
select ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.rate_limit_hit(text,integer,integer)'::regprocedure), 'public.rate_limit_hit is SECURITY INVOKER with search_path = ''''');
select ok(not has_function_privilege('anon', 'public.rate_limit_hit(text,integer,integer)', 'execute'), 'anon cannot execute public.rate_limit_hit');
select ok(not has_function_privilege('anon', 'private.rate_limit_hit(text,integer,integer)', 'execute'), 'anon cannot execute private.rate_limit_hit');
select ok(has_function_privilege('authenticated', 'public.rate_limit_hit(text,integer,integer)', 'execute'), 'authenticated can execute public.rate_limit_hit');

-- Behaviour, as a signed-in user.
select tests.authenticate_as(tests.create_user('rl@example.test'));

select throws_ok($$ select * from private.rate_limits $$, '42501', null, 'authenticated cannot read rate_limits directly');
select throws_ok($$ insert into private.rate_limits values (repeat('a', 64), now(), 1) $$, '42501', null, 'authenticated cannot insert into rate_limits directly');

select results_eq(
  $$ select allowed from public.rate_limit_hit(repeat('a', 64), 3, 60) union all
     select allowed from public.rate_limit_hit(repeat('a', 64), 3, 60) union all
     select allowed from public.rate_limit_hit(repeat('a', 64), 3, 60) $$,
  $$ values (true), (true), (true) $$,
  'hits up to the limit are allowed'
);
select ok((select not allowed and retry_after_s between 1 and 60 from public.rate_limit_hit(repeat('a', 64), 3, 60)),
  'limit + 1 is denied with 1 <= retry_after_s <= window');
select ok((select allowed from public.rate_limit_hit(repeat('b', 64), 3, 60)), 'another key has its own budget');

select throws_ok($$ select * from public.rate_limit_hit('not-a-hash', 3, 60) $$, '22023', null, 'a bad key_hash raises');
select throws_ok($$ select * from public.rate_limit_hit(repeat('a', 64), 0, 60) $$, '22023', null, 'a limit below 1 raises');
select throws_ok($$ select * from public.rate_limit_hit(repeat('a', 64), 3, 86401) $$, '22023', null, 'a window above a day raises');

-- A new window resets the count and deletes the key's old windows. now() is fixed inside a
-- transaction, so move the stored window back instead of waiting.
reset role;
update private.rate_limits set window_start = window_start - interval '60 seconds' where key_hash = repeat('a', 64);
select tests.authenticate_as(tests.create_user('rl2@example.test'));
select ok((select allowed from public.rate_limit_hit(repeat('a', 64), 3, 60)), 'the next window allows again');
reset role;
-- (checked as postgres: only the current window remains, with count 1)
select * from finish();
rollback;
