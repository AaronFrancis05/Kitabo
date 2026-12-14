-- categories: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- Pack categories are copied in by the system (seed_categories); owner and accountant add and
-- edit custom ones. Codes are never reused, so nothing is deleted.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();
insert into public.categories (business_id, code, name_en, allowed_kinds)
values (tests.id('biz_a'), 'rent', 'Rent', '{expense}'), (tests.id('biz_b'), 'rent', 'Rent', '{expense}');

select plan(43);

--                    table         op        tenant  owner/staff/accountant/viewer
select tests.matrix('categories', 'select', 'A', 'YYYN', $$select 1 from public.categories where business_id = {biz}$$);
select tests.matrix('categories', 'select', 'B', 'NNNN', $$select 1 from public.categories where business_id = {biz}$$);
select tests.matrix('categories', 'insert', 'A', 'YNYN', $$insert into public.categories (business_id, code, name_en, allowed_kinds) values ({biz}, 'transport', 'Transport', '{expense}')$$);
select tests.matrix('categories', 'insert', 'B', 'NNNN', $$insert into public.categories (business_id, code, name_en, allowed_kinds) values ({biz}, 'transport', 'Transport', '{expense}')$$);
select tests.matrix('categories', 'update pack', 'A', 'NNNN', $$update public.categories set name_en = 'X' where business_id = {biz} and not is_custom$$);
select tests.matrix('categories', 'update custom', 'A', 'YNYN', $$update public.categories set name_en = 'Shop rent' where business_id = {biz} and code = 'rent'$$);
select tests.matrix('categories', 'update custom', 'B', 'NNNN', $$update public.categories set name_en = 'Shop rent' where business_id = {biz} and code = 'rent'$$);
select tests.matrix('categories', 'delete', 'A', 'NNNN', $$delete from public.categories where business_id = {biz} and code = 'rent'$$);
select tests.matrix('categories', 'delete', 'B', 'NNNN', $$delete from public.categories where business_id = {biz}$$);

-- seed_categories: system only, idempotent, data in, never SQL literals (invariant 14).
select is(private.seed_categories(tests.id('biz_a'), tests.category_pack()), 0, 'seeding twice adds nothing');
select throws_ok($$select private.seed_categories(tests.id('biz_a'), '{"code": "x"}')$$, '22023', null,
                 'the pack must be a JSON array');
select is(tests.attempt_as('a_owner', 'A', $$select private.seed_categories({biz}, '[]')$$), 'denied',
          'a user cannot call seed_categories');
select is(tests.attempt_as('service', 'A', $$select private.seed_categories({biz}, '[]')$$), 'allowed',
          'the service role can call seed_categories');
select is((select name_lg from public.categories where id = tests.id('a_cat_sales')), 'Okutunda',
          'names come from the pack');

-- A user can only add custom categories, and codes are unique per business.
select is(tests.attempt_as('a_owner', 'A', $$insert into public.categories (business_id, code, name_en, allowed_kinds, is_custom) values ({biz}, 'fake', 'Fake', '{sale}', false)$$),
          'denied', 'a user cannot insert a pack (non-custom) category');
select throws_ok($$insert into public.categories (business_id, code, name_en, allowed_kinds) values (tests.id('biz_a'), 'sales', 'Again', '{sale}')$$,
                 '23505', null, 'a code is never reused within a business');

select * from finish();
rollback;
