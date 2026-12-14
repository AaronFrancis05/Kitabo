-- categorization_rules: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- Learned rules change how every later transaction is filed, so only owner and accountant manage them.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(37);

--                    table                   op        tenant  owner/staff/accountant/viewer
select tests.matrix('categorization_rules', 'select', 'A', 'YNYN', $$select 1 from public.categorization_rules where business_id = {biz}$$);
select tests.matrix('categorization_rules', 'select', 'B', 'NNNN', $$select 1 from public.categorization_rules where business_id = {biz}$$);
select tests.matrix('categorization_rules', 'insert', 'A', 'YNYN', $$insert into public.categorization_rules (business_id, match, set_kind, created_by) values ({biz}, '{"description_regex": "airtime"}', 'expense', {me})$$);
select tests.matrix('categorization_rules', 'insert', 'B', 'NNNN', $$insert into public.categorization_rules (business_id, match, set_kind, created_by) values ({biz}, '{"description_regex": "airtime"}', 'expense', {me})$$);
select tests.matrix('categorization_rules', 'update', 'A', 'YNYN', $$update public.categorization_rules set priority = 5 where business_id = {biz}$$);
select tests.matrix('categorization_rules', 'update', 'B', 'NNNN', $$update public.categorization_rules set priority = 5 where business_id = {biz}$$);
select tests.matrix('categorization_rules', 'delete', 'A', 'YNYN', $$delete from public.categorization_rules where business_id = {biz}$$);
select tests.matrix('categorization_rules', 'delete', 'B', 'NNNN', $$delete from public.categorization_rules where business_id = {biz}$$);

select is(tests.attempt_as('a_accountant', 'A', $$insert into public.categorization_rules (business_id, match, set_kind, created_by) values ({biz}, '{"description_regex": "x"}', 'expense', {out})$$),
          'denied', 'a rule is recorded as created by its real author');
select is(tests.attempt_as('a_owner', 'A', $$update public.categorization_rules set hits = 99 where business_id = {biz}$$),
          'denied', 'users cannot fake a rule''s hit count (column grant)');
select throws_ok($$insert into public.categorization_rules (business_id, match, set_category_id) values (tests.id('biz_a'), '{"account_id": "x"}', tests.id('b_cat_sales'))$$,
                 '23503', null, 'a rule cannot file into another business''s category');
select throws_ok($$insert into public.categorization_rules (business_id, match, set_kind) values (tests.id('biz_a'), '{}', 'expense')$$,
                 '23514', null, 'a rule must match something');
select throws_ok($$insert into public.categorization_rules (business_id, match) values (tests.id('biz_a'), '{"account_id": "x"}')$$,
                 '23514', null, 'a rule must set a kind or a category');

select * from finish();
rollback;
