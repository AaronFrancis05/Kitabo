-- B23 step 9 · the admin-grant audit (invariant 13, SEC-27). service_role only; one row per business
-- the target belongs to; a user with no membership is refused, so no grant goes unrecorded.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(9);

-- ---------------------------------------------------------------- fence
select ok(not exists (select 1 from (values ('anon'), ('authenticated')) r(role), (values ('public.'), ('private.')) s(sch)
                       where has_function_privilege(r.role, s.sch || 'admin_grant_audit(uuid)', 'execute')),
  'anon and authenticated cannot write the admin-grant audit');
select ok(has_function_privilege('service_role', 'public.admin_grant_audit(uuid)', 'execute'), 'service_role can');
select ok((select p.prosecdef and p.proowner = 'kitabo_definer'::regrole and coalesce('search_path=""' = any (p.proconfig), false)
             from pg_proc p where p.oid = 'private.admin_grant_audit(uuid)'::regprocedure),
  'the private function is SECURITY DEFINER, owned by kitabo_definer, with an empty search_path');

-- ---------------------------------------------------------------- behaviour
-- a_owner also gets a membership in tenant b, so the grant is recorded twice.
insert into public.memberships (business_id, profile_id, role) values (tests.id('biz_b'), tests.id('a_owner'), 'accountant');
create temp table _lonely as select tests.create_user('b23-lonely@example.test') as id;
grant select on _lonely to service_role;

set local role service_role;
select is(public.admin_grant_audit(tests.id('a_owner')), 2, 'one audit row per business the target belongs to');
select throws_ok($$ select public.admin_grant_audit((select id from _lonely)) $$, 'P0002', null,
  'a user with no membership is refused');
select throws_ok($$ select public.admin_grant_audit(null) $$, '22004', null, 'a null id is refused');
reset role;

select is((select count(*)::int from public.audit_log where action = 'auth.admin_grant' and entity_id = tests.id('a_owner')::text
             and actor_kind = 'system' and actor_id is null and after = '{"app_role": "admin"}'::jsonb), 2,
  'the rows name the action, the target and the role, with the system as actor');
select is((select array_agg(business_id order by business_id) from public.audit_log
            where action = 'auth.admin_grant' and entity_id = tests.id('a_owner')::text),
          (select array_agg(b order by b) from unnest(array[tests.id('biz_a'), tests.id('biz_b')]) b),
  'one row in each of the two businesses');
select is((select count(*)::int from public.audit_log where action = 'auth.admin_grant' and entity_id = (select id from _lonely)::text), 0,
  'nothing is written for a refused grant');

select * from finish();
rollback;
