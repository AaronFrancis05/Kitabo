-- profiles: 4 roles × select/insert/update/delete × own (A) and other (B) tenant, plus anon (SEC-13).
-- "Tenant T" here means the profile of T's staff member ({staff}).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(40);

--                    table       op        tenant  owner/staff/accountant/viewer
-- Owner sees its members' profiles; staff sees itself; accountant and viewer see only themselves.
select tests.matrix('profiles', 'select', 'A', 'YYNN', $$select 1 from public.profiles where id = {staff}$$);
select tests.matrix('profiles', 'select', 'B', 'NNNN', $$select 1 from public.profiles where id = {staff}$$);
select tests.matrix('profiles', 'insert', 'A', 'NNNN', $$insert into public.profiles (id, phone_hash, phone_masked) values ({out}, 'h-new', '2567XXXXX999')$$);
select tests.matrix('profiles', 'insert', 'B', 'NNNN', $$insert into public.profiles (id, phone_hash, phone_masked) values ({out}, 'h-new', '2567XXXXX999')$$);
select tests.matrix('profiles', 'update', 'A', 'NYNN', $$update public.profiles set locale = 'lg' where id = {staff}$$);
select tests.matrix('profiles', 'update', 'B', 'NNNN', $$update public.profiles set locale = 'lg' where id = {staff}$$);
select tests.matrix('profiles', 'delete', 'A', 'NNNN', $$delete from public.profiles where id = {staff}$$);
select tests.matrix('profiles', 'delete', 'B', 'NNNN', $$delete from public.profiles where id = {staff}$$);

-- Every member reads and edits its own profile; nobody edits phone columns.
select is(tests.attempt_as('a_viewer', 'A', $$select 1 from public.profiles where id = {me}$$), 'allowed', 'a viewer reads its own profile');
select is(tests.attempt_as('a_accountant', 'A', $$update public.profiles set locale = 'lg' where id = {me}$$), 'allowed', 'an accountant changes its own locale');
select is(tests.attempt_as('a_staff', 'A', $$update public.profiles set phone_masked = '2567XXXXX000' where id = {me}$$), 'denied', 'nobody changes phone_masked (column grant)');
select is(tests.attempt_as('anon', 'A', $$select 1 from public.profiles$$), 'denied', 'anon cannot read profiles');

-- A raw phone number can never be stored as the masked value (invariant 12).
select throws_ok($$insert into public.profiles (id, phone_hash, phone_masked)
                   values (tests.id('outsider'), 'h-x', '256712345678')$$,
                 '23514', null, 'phone_masked rejects an unmasked number');

-- B23 (ADR-0023): a web account has no phone until it connects one; the two phone columns go together.
select lives_ok($$insert into public.profiles (id) values (tests.create_user('nophone@example.test'))$$,
                'a profile may have no phone (web account, not yet connected)');
select throws_ok($$insert into public.profiles (id, phone_hash) values (tests.create_user('half1@example.test'), 'h-half')$$,
                 '23514', null, 'a phone hash without a mask is refused');
select throws_ok($$insert into public.profiles (id, phone_masked) values (tests.create_user('half2@example.test'), '2567XXXXX998')$$,
                 '23514', null, 'a mask without a phone hash is refused');

reset role;
select * from finish();
rollback;
