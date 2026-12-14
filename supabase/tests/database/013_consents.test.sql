-- consents: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- A consent is evidence: members give and revoke their own, once; nobody deletes one.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(41);

--                    table       op        tenant  owner/staff/accountant/viewer
select tests.matrix('consents', 'select', 'A', 'YYYY', $$select 1 from public.consents where business_id = {biz}$$);
select tests.matrix('consents', 'select', 'B', 'NNNN', $$select 1 from public.consents where business_id = {biz}$$);
select tests.matrix('consents', 'insert', 'A', 'YYYY', $$insert into public.consents (business_id, profile_id, kind, version) values ({biz}, {me}, 'ai_processing', 'v1')$$);
select tests.matrix('consents', 'insert', 'B', 'NNNN', $$insert into public.consents (business_id, profile_id, kind, version) values ({biz}, {me}, 'ai_processing', 'v1')$$);
select tests.matrix('consents', 'update', 'A', 'YYYY', $$update public.consents set revoked_at = now() where business_id = {biz} and profile_id = {me}$$);
select tests.matrix('consents', 'update', 'B', 'NNNN', $$update public.consents set revoked_at = now() where business_id = {biz} and profile_id = {staff}$$);
select tests.matrix('consents', 'delete', 'A', 'NNNN', $$delete from public.consents where business_id = {biz} and profile_id = {me}$$);
select tests.matrix('consents', 'delete', 'B', 'NNNN', $$delete from public.consents where business_id = {biz}$$);

-- Only for yourself.
select is(tests.attempt_as('a_owner', 'A', $$insert into public.consents (business_id, profile_id, kind, version) values ({biz}, {staff}, 'ai_processing', 'v1')$$),
          'denied', 'the owner cannot give consent on behalf of staff');
select is(tests.attempt_as('a_owner', 'A', $$update public.consents set revoked_at = now() where profile_id = {staff}$$),
          'denied', 'the owner cannot revoke a staff member''s consent');
select is(tests.attempt_as('a_staff', 'A', $$update public.consents set version = 'v2' where profile_id = {me}$$),
          'denied', 'nobody rewrites a consent''s version (column grant)');
select is(tests.attempt_as('anon', 'A', $$select 1 from public.consents$$), 'denied', 'anon cannot read consents');

select tests.authenticate_as(tests.id('a_owner'));
select is((select count(*)::int from public.consents), 4, 'the owner sees the 4 consents of A, none of B');
reset role;

-- Revoked once, at the database's clock, never again.
select lives_ok($$update public.consents set revoked_at = '2099-01-01' where profile_id = tests.id('a_staff')$$,
                'a consent can be revoked');
select is((select revoked_at from public.consents where profile_id = tests.id('a_staff')), now(),
          'revoked_at is the database clock, not the client''s value');
select throws_ok($$update public.consents set revoked_at = now() where profile_id = tests.id('a_staff')$$,
                 '42501', null, 'a revoked consent cannot be revoked again');
select throws_ok($$update public.consents set revoked_at = null where profile_id = tests.id('a_owner')$$,
                 '42501', null, 'an update that does not revoke is refused');

select * from finish();
rollback;
