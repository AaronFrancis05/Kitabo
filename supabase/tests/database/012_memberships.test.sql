-- memberships: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13),
-- one owner per business, the owner row is untouchable, and removal cuts access at once (SEC-18).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(42);

--                       table          op        tenant  owner/staff/accountant/viewer
select tests.matrix('memberships', 'select', 'A', 'YYYY', $$select 1 from public.memberships where business_id = {biz}$$);
select tests.matrix('memberships', 'select', 'B', 'NNNN', $$select 1 from public.memberships where business_id = {biz}$$);
select tests.matrix('memberships', 'insert', 'A', 'YNNN', $$insert into public.memberships (business_id, profile_id, role) values ({biz}, {out}, 'staff')$$);
select tests.matrix('memberships', 'insert', 'B', 'NNNN', $$insert into public.memberships (business_id, profile_id, role) values ({biz}, {out}, 'staff')$$);
select tests.matrix('memberships', 'update', 'A', 'YNNN', $$update public.memberships set role = 'accountant' where business_id = {biz} and profile_id = {staff}$$);
select tests.matrix('memberships', 'update', 'B', 'NNNN', $$update public.memberships set role = 'accountant' where business_id = {biz} and profile_id = {staff}$$);
select tests.matrix('memberships', 'delete', 'A', 'YNNN', $$delete from public.memberships where business_id = {biz} and profile_id = {staff}$$);
select tests.matrix('memberships', 'delete', 'B', 'NNNN', $$delete from public.memberships where business_id = {biz} and profile_id = {staff}$$);

-- What each role sees: the owner sees the team, everyone else only their own row.
select tests.authenticate_as(tests.id('a_owner'));
select is((select count(*)::int from public.memberships), 4, 'the owner sees all 4 memberships of A, none of B');
select tests.authenticate_as(tests.id('a_staff'));
select is((select count(*)::int from public.memberships), 1, 'staff sees only its own membership');
reset role;

-- The owner row: no second owner, no self-removal, no promotion to owner.
select is(tests.attempt_as('a_owner', 'A', $$insert into public.memberships (business_id, profile_id, role) values ({biz}, {out}, 'owner')$$),
          'denied', 'the owner cannot add a second owner');
select is(tests.attempt_as('a_owner', 'A', $$delete from public.memberships where business_id = {biz} and profile_id = {me}$$),
          'denied', 'the owner cannot remove its own owner membership');
select is(tests.attempt_as('a_owner', 'A', $$update public.memberships set role = 'owner' where business_id = {biz} and profile_id = {staff}$$),
          'denied', 'the owner cannot promote anyone to owner');
select is(tests.attempt_as('a_staff', 'A', $$delete from public.memberships where business_id = {biz} and profile_id = {me}$$),
          'denied', 'staff cannot remove memberships, even its own');
select throws_ok($$insert into public.memberships (business_id, profile_id, role)
                   values (tests.id('biz_a'), tests.id('outsider'), 'owner')$$,
                 '23505', null, 'even the system path cannot create a second owner (unique index)');

-- SEC-18: the owner removes the staff member; staff loses every A row on its next query.
select tests.authenticate_as(tests.id('a_owner'));
select lives_ok($$delete from public.memberships where business_id = tests.id('biz_a') and profile_id = tests.id('a_staff')$$,
                'the owner removes the staff member');
select tests.authenticate_as(tests.id('a_staff'));
select is((select count(*)::int from public.businesses), 0, 'SEC-18: removed staff sees no business');
select is((select count(*)::int from public.consents), 0, 'SEC-18: removed staff sees no consents');
reset role;

select * from finish();
rollback;
