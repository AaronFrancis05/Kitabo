-- businesses: 4 roles × select/insert/update/delete × own (A) and other (B) tenant, plus anon (SEC-13).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(36);

--                     table         op        tenant  owner/staff/accountant/viewer
select tests.matrix('businesses', 'select', 'A', 'YYYY', $$select 1 from public.businesses where id = {biz}$$);
select tests.matrix('businesses', 'select', 'B', 'NNNN', $$select 1 from public.businesses where id = {biz}$$);
select tests.matrix('businesses', 'insert', 'A', 'NNNN', $$insert into public.businesses (name) values ('New shop')$$);
select tests.matrix('businesses', 'insert', 'B', 'NNNN', $$insert into public.businesses (id, name) values ({biz}, 'Clash')$$);
select tests.matrix('businesses', 'update', 'A', 'YNNN', $$update public.businesses set name = 'Renamed' where id = {biz}$$);
select tests.matrix('businesses', 'update', 'B', 'NNNN', $$update public.businesses set name = 'Renamed' where id = {biz}$$);
select tests.matrix('businesses', 'delete', 'A', 'NNNN', $$delete from public.businesses where id = {biz}$$);
select tests.matrix('businesses', 'delete', 'B', 'NNNN', $$delete from public.businesses where id = {biz}$$);

-- Column grants: even the owner can't change anything but the name.
select is(tests.attempt_as('a_owner', 'A', $$update public.businesses set base_currency = 'USD' where id = {biz}$$),
          'denied', 'owner cannot change base_currency (column grant)');

-- Signed-out visitors and outsiders see nothing.
select is(tests.attempt_as('anon', 'A', $$select 1 from public.businesses$$), 'denied', 'anon cannot read businesses');
select is(tests.attempt_as('outsider', 'A', $$select 1 from public.businesses$$), 'denied', 'an outsider sees no business');

-- The service role (system path, B19) can create a business.
select is(tests.attempt_as('service', 'A', $$insert into public.businesses (name) values ('Onboarded')$$),
          'allowed', 'the service role can create a business');

reset role;
select * from finish();
rollback;
