-- accounts: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- Wallets are created by the system (onboarding, first statement); the owner renames or archives them.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(39);

--                    table       op        tenant  owner/staff/accountant/viewer
select tests.matrix('accounts', 'select', 'A', 'YYYN', $$select 1 from public.accounts where business_id = {biz}$$);
select tests.matrix('accounts', 'select', 'B', 'NNNN', $$select 1 from public.accounts where business_id = {biz}$$);
select tests.matrix('accounts', 'insert', 'A', 'NNNN', $$insert into public.accounts (business_id, kind, display_name) values ({biz}, 'bank', 'Stanbic')$$);
select tests.matrix('accounts', 'insert', 'B', 'NNNN', $$insert into public.accounts (business_id, kind, display_name) values ({biz}, 'bank', 'Stanbic')$$);
select tests.matrix('accounts', 'update', 'A', 'YNNN', $$update public.accounts set display_name = 'Main MTN' where business_id = {biz}$$);
select tests.matrix('accounts', 'update', 'B', 'NNNN', $$update public.accounts set display_name = 'Main MTN' where business_id = {biz}$$);
select tests.matrix('accounts', 'delete', 'A', 'NNNN', $$delete from public.accounts where business_id = {biz}$$);
select tests.matrix('accounts', 'delete', 'B', 'NNNN', $$delete from public.accounts where business_id = {biz}$$);

-- Column grants: the owner may only rename and archive.
select is(tests.attempt_as('a_owner', 'A', $$update public.accounts set kind = 'bank' where business_id = {biz}$$),
          'denied', 'the owner cannot change an account''s kind (column grant)');
select is(tests.attempt_as('a_owner', 'A', $$update public.accounts set opening_balance_minor = 1 where business_id = {biz}$$),
          'denied', 'the owner cannot rewrite the opening balance (column grant)');
select is(tests.attempt_as('anon', 'A', $$select 1 from public.accounts$$), 'denied', 'anon cannot read accounts');

-- Shape rules (domain.md §3).
select throws_ok($$insert into public.accounts (business_id, kind, display_name) values (tests.id('biz_a'), 'cash', 'Second till')$$,
                 '23505', null, 'one active cash account per business');
select throws_ok($$insert into public.accounts (business_id, kind, display_name) values (tests.id('biz_a'), 'mobile_money', 'No provider')$$,
                 '23514', null, 'a mobile money account needs a provider');
select throws_ok($$insert into public.accounts (business_id, kind, provider, display_name, msisdn_hash, msisdn_masked)
                   values (tests.id('biz_a'), 'mobile_money', 'airtel_money', 'Airtel', 'h', '256701234567')$$,
                 '23514', null, 'a wallet number is stored masked, never raw');
select lives_ok($$update public.accounts set archived_at = now() where id = tests.id('a_cash');
                  insert into public.accounts (business_id, kind, display_name) values (tests.id('biz_a'), 'cash', 'New till')$$,
                'a new cash account is allowed once the old one is archived');

select * from finish();
rollback;
