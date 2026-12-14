-- transaction_sources: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- The proof behind every number: written by the system, read by those who see the books.
-- Also: the 4 locator shapes (domain.md §6), the excerpt phone backstop (invariant 12), tenant FKs.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(43);

--                    table                  op        tenant  owner/staff/accountant/viewer
select tests.matrix('transaction_sources', 'select', 'A', 'YYYN', $$select 1 from public.transaction_sources where business_id = {biz}$$);
select tests.matrix('transaction_sources', 'select', 'B', 'NNNN', $$select 1 from public.transaction_sources where business_id = {biz}$$);
select tests.matrix('transaction_sources', 'insert', 'A', 'NNNN', $$insert into public.transaction_sources (business_id, transaction_id, source_id, locator) select business_id, id, tests.id('a_src'), '{"page": 9, "line": 9}' from public.transactions where id = tests.id('a_sale') and business_id = {biz}$$);
select tests.matrix('transaction_sources', 'insert', 'B', 'NNNN', $$insert into public.transaction_sources (business_id, transaction_id, source_id, locator) values ({biz}, tests.id('b_sale'), tests.id('b_src'), '{"page": 9, "line": 9}')$$);
select tests.matrix('transaction_sources', 'update', 'A', 'NNNN', $$update public.transaction_sources set locator = '{"page": 2, "line": 1}' where business_id = {biz}$$);
select tests.matrix('transaction_sources', 'update', 'B', 'NNNN', $$update public.transaction_sources set locator = '{"page": 2, "line": 1}' where business_id = {biz}$$);
select tests.matrix('transaction_sources', 'delete', 'A', 'NNNN', $$delete from public.transaction_sources where business_id = {biz}$$);
select tests.matrix('transaction_sources', 'delete', 'B', 'NNNN', $$delete from public.transaction_sources where business_id = {biz}$$);

-- domain.md §6 locators.
select ok(private.locator_valid('{"page": 1, "line": 4}'), 'statement locator {page, line}');
select ok(private.locator_valid('{"bbox": [0.1, 0.2, 0.5, 0.3], "page": 1}'), 'image locator {bbox, page}');
select ok(private.locator_valid('{"start_ms": 0, "end_ms": 1500}'), 'voice locator {start_ms, end_ms}');
select ok(private.locator_valid('{"char_start": 3, "char_end": 9}'), 'text locator {char_start, char_end}');
select ok(not private.locator_valid('{"page": 1, "line": 4, "note": "x"}'), 'a locator has no extra keys');
select ok(not private.locator_valid('{"bbox": [0.1, 0.2, 1.5, 0.3], "page": 1}'), 'a bbox is normalised 0–1');
select ok(not private.locator_valid('{"start_ms": 900, "end_ms": 100}'), 'a clip ends after it starts');
select ok(not private.locator_valid('[1, 2]'), 'a locator is an object');

-- Invariant 12 backstop: no raw phone in the excerpt that outlives the file.
select throws_ok($$update public.transaction_sources set excerpt = 'Sent to 0772123456 MUKASA' where transaction_id = tests.id('a_fee')$$,
                 '23514', null, 'an excerpt cannot hold a raw phone number');
select lives_ok($$update public.transaction_sources set excerpt = 'Ref 10234567891 fee' where transaction_id = tests.id('a_fee')$$,
                'a long provider reference is not mistaken for a phone');

-- Invariant 1: proof can't come from another tenant's file.
select throws_ok($$insert into public.transaction_sources (business_id, transaction_id, source_id, locator)
                   values (tests.id('biz_a'), tests.id('a_fee'), tests.id('b_src'), '{"page": 1, "line": 1}')$$,
                 '23503', null, 'a transaction cannot cite another business''s file');

select * from finish();
rollback;
