-- counterparties: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- Created by the system from statements; members who capture may rename them.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(36);

--                    table             op        tenant  owner/staff/accountant/viewer
select tests.matrix('counterparties', 'select', 'A', 'YYYN', $$select 1 from public.counterparties where business_id = {biz}$$);
select tests.matrix('counterparties', 'select', 'B', 'NNNN', $$select 1 from public.counterparties where business_id = {biz}$$);
select tests.matrix('counterparties', 'insert', 'A', 'NNNN', $$insert into public.counterparties (business_id, display_name) values ({biz}, 'Nakato')$$);
select tests.matrix('counterparties', 'insert', 'B', 'NNNN', $$insert into public.counterparties (business_id, display_name) values ({biz}, 'Nakato')$$);
select tests.matrix('counterparties', 'update', 'A', 'YYYN', $$update public.counterparties set display_name = 'Mukasa Traders Ltd' where business_id = {biz}$$);
select tests.matrix('counterparties', 'update', 'B', 'NNNN', $$update public.counterparties set display_name = 'Mukasa Traders Ltd' where business_id = {biz}$$);
select tests.matrix('counterparties', 'delete', 'A', 'NNNN', $$delete from public.counterparties where business_id = {biz}$$);
select tests.matrix('counterparties', 'delete', 'B', 'NNNN', $$delete from public.counterparties where business_id = {biz}$$);

select is(tests.attempt_as('a_owner', 'A', $$update public.counterparties set phone_hash = 'other' where business_id = {biz}$$),
          'denied', 'nobody rewrites a counterparty''s phone hash (column grant)');
select throws_ok($$insert into public.counterparties (business_id, display_name, phone_hash, phone_masked)
                   values (tests.id('biz_a'), 'Same phone', 'cp-a', '2567XXXXX777')$$,
                 '23505', null, 'one counterparty per phone hash within a business');
select lives_ok($$insert into public.counterparties (business_id, display_name, phone_hash, phone_masked)
                  values (tests.id('biz_b'), 'Same phone', 'cp-a', '2567XXXXX777')$$,
                'the same phone may be a counterparty of another business');
select throws_ok($$insert into public.counterparties (business_id, display_name, phone_hash) values (tests.id('biz_a'), 'Half', 'h2')$$,
                 '23514', null, 'a phone hash always comes with its masked form');

select * from finish();
rollback;
