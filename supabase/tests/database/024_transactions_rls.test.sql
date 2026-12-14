-- transactions: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- Users answer review questions (status, kind, category, counterparty); owner and accountant on any
-- row, staff only on what they captured (domain.md §2). Everything else is a system path.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(43);

select lives_ok($$set constraints all immediate; set constraints all deferred$$,
                'the books fixture satisfies every deferred ledger check');

--                    table           op        tenant  owner/staff/accountant/viewer
select tests.matrix('transactions', 'select', 'A', 'YYYN', $$select 1 from public.transactions where business_id = {biz}$$);
select tests.matrix('transactions', 'select', 'B', 'NNNN', $$select 1 from public.transactions where business_id = {biz}$$);
select tests.matrix('transactions', 'insert', 'A', 'NNNN', $$insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, confidence_bp, status, extractor_version, prompt_version) values ({biz}, tests.id('a_mtn'), 'expense', 'out', 100, 'UGX', now(), 5000, 'needs_review', 'web@1', 'none')$$);
select tests.matrix('transactions', 'insert', 'B', 'NNNN', $$insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, confidence_bp, status, extractor_version, prompt_version) values ({biz}, tests.id('b_mtn'), 'expense', 'out', 100, 'UGX', now(), 5000, 'needs_review', 'web@1', 'none')$$);
-- a_fee was captured by the owner: staff may not answer it.
select tests.matrix('transactions', 'update others''', 'A', 'YNYN', $$update public.transactions set status = 'confirmed' where id = tests.id('a_fee') and business_id = {biz}$$);
-- a_sale was captured by staff: staff may reopen it.
select tests.matrix('transactions', 'update own capture', 'A', 'YYYN', $$update public.transactions set status = 'needs_review' where id = tests.id('a_sale') and business_id = {biz}$$);
select tests.matrix('transactions', 'update', 'B', 'NNNN', $$update public.transactions set category_id = null where business_id = {biz}$$);
select tests.matrix('transactions', 'delete', 'A', 'NNNN', $$delete from public.transactions where business_id = {biz}$$);
select tests.matrix('transactions', 'delete', 'B', 'NNNN', $$delete from public.transactions where business_id = {biz}$$);

-- Column grants: only the review fields.
select is(tests.attempt_as('a_staff', 'A', $$update public.transactions set amount_minor = 1 where id = tests.id('a_sale')$$),
          'denied', 'nobody edits an amount from the app (column grant)');
select is(tests.attempt_as('a_owner', 'A', $$update public.transactions set confidence_bp = 10000 where business_id = {biz}$$),
          'denied', 'nobody raises a confidence score (column grant, invariant 7)');
select is(tests.attempt_as('a_owner', 'A', $$update public.transactions set business_date = '2000-01-01' where business_id = {biz}$$),
          'denied', 'nobody writes the business date (column grant, invariant 4)');
select is(tests.attempt_as('a_owner', 'A', $$update public.transactions set merged_into_id = tests.id('a_sale') where id = tests.id('a_fee')$$),
          'denied', 'merging is a system path (column grant)');
select is(tests.attempt_as('anon', 'A', $$select 1 from public.transactions$$), 'denied', 'anon cannot read transactions');

select tests.authenticate_as(tests.id('a_owner'));
select throws_ok($$update public.transactions set status = 'merged' where id = tests.id('a_fee')$$,
                 '23514', null, 'a user cannot mark a transaction merged (no target, CHECK)');
reset role;
select set_config('request.jwt.claims', '', true);

select * from finish();
rollback;
