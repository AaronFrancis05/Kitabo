-- The ledger's rules, each attacked directly (domain.md §4–7, §16; flows.md §9).
-- Writes run as the table owner (a system path). Deferred checks are forced with
-- `set constraints all immediate`; every case sets them back to deferred, so one failure cannot cascade.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(40);

-- §16.1 and invariant 3: money.
select throws_ok($$select tests.new_txn('a', p_amount => 0)$$, '23514', null, 'an amount is greater than zero');
select throws_ok($$select tests.new_txn('a', p_currency => 'USD')$$, '23514', null, 'v1: the business currency only');
select lives_ok($$create temp table _big on commit drop as select tests.new_txn('a', p_amount => 9007199254740993) as id$$,
                'an amount above 2^53 is stored');
select is((select amount_minor::text from public.transactions where id = (select id from _big)), '9007199254740993',
          'and read back exactly as text (ADR-0008)');

-- §16.3: kind and direction (domain.md §4).
select throws_ok($$select tests.new_txn('a', 'drawing', 'in')$$, '23514', null, 'a drawing never comes in');
select throws_ok($$select tests.new_txn('a', 'other_income', 'out')$$, '23514', null, 'other income never goes out');
select lives_ok($$select tests.new_txn('a', 'stock_purchase', 'in')$$, 'a supplier refund (reversed stock purchase) is allowed');

-- §16.4: a refund to a customer can't be confirmed without the customer.
select throws_ok($$select tests.new_txn('a', 'sale', 'out', p_status => 'confirmed', p_confidence => 9000::smallint)$$,
                 '23514', null, 'a confirmed customer refund needs a counterparty');
select lives_ok($$select tests.new_txn('a', 'sale', 'out')$$, 'an unknown refund waits in needs_review');

-- §16.7: the category allows the kind.
select throws_ok($$select tests.new_txn('a', 'expense', 'out', p_category => tests.id('a_cat_sales'))$$,
                 '23514', null, 'a category only files the kinds it allows');

-- Invariant 7: a low score never starts confirmed; nothing starts rejected or merged.
select throws_ok($$select tests.new_txn('a', p_status => 'confirmed', p_confidence => 7999::smallint)$$,
                 '23514', null, 'below 8000 bp it starts in needs_review');
select lives_ok($$select tests.new_txn('a', p_status => 'confirmed', p_confidence => 8000::smallint)$$,
                'at 8000 bp it may start confirmed');
select throws_ok($$select tests.new_txn('a', p_status => 'rejected')$$, '23514', null, 'nothing starts rejected');

-- Invariant 4: the business date is Kampala's, derived, never written.
select lives_ok($$create temp table _late on commit drop as
                  select tests.new_txn('a', p_occurred_at => '2026-03-31 22:30+00') as id$$,
                'a late-night UTC transaction is stored');
select is((select business_date from public.transactions where id = (select id from _late)), '2026-04-01'::date,
          '22:30 UTC on 31 March is 1 April in Kampala');
select lives_ok($$update public.transactions set business_date = '2000-01-01' where id = (select id from _late)$$,
                'a system write to business_date is accepted');
select is((select business_date from public.transactions where id = (select id from _late)), '2026-04-01'::date,
          'but the trigger re-derives it');

-- Invariant 9: flows.md §9 edges.
select lives_ok($$update public.transactions set status = 'confirmed' where id = tests.id('a_fee')$$, 'needs_review → confirmed');
select lives_ok($$update public.transactions set status = 'needs_review' where id = tests.id('a_fee')$$, 'confirmed → needs_review');
select lives_ok($$update public.transactions set status = 'rejected' where id = tests.id('a_fee')$$, 'needs_review → rejected');
select throws_ok($$update public.transactions set status = 'confirmed' where id = tests.id('a_fee')$$,
                 '23514', null, 'rejected → confirmed is not an edge');
select lives_ok($$update public.transactions set status = 'needs_review' where id = tests.id('a_fee')$$, 'rejected → needs_review');
select throws_ok($$update public.transactions set status = 'rejected' where id = tests.id('a_sale')$$,
                 '23514', null, 'confirmed → rejected is not an edge');

-- §16.6: merges.
select throws_ok($$update public.transactions set status = 'merged', merged_into_id = id where id = tests.id('a_fee')$$,
                 '23514', null, 'a transaction cannot merge into itself');
select lives_ok($$update public.transactions set status = 'merged', merged_into_id = tests.id('a_sale') where id = tests.id('a_fee')$$,
                'needs_review → merged into a live transaction');
select throws_ok($$update public.transactions set status = 'needs_review' where id = tests.id('a_fee')$$,
                 '23514', null, 'a merged transaction is final');
select throws_ok($$create temp table _r on commit drop as select tests.new_txn('a') as id;
                   update public.transactions set status = 'merged', merged_into_id = tests.id('a_fee')
                    where id = (select id from _r)$$,
                 '23514', null, 'nothing merges into a merged transaction');
select throws_ok($$update public.transactions set status = 'merged', merged_into_id = tests.id('a_tr_out') where id = tests.id('a_sale')$$,
                 '23514', null, 'a transaction others are merged into cannot itself be merged');

-- Invariant 5 (deferred): proof for every live number.
select throws_ok($$select tests.new_txn('a', p_with_source => false); set constraints all immediate; set constraints all deferred$$,
                 '23514', null, 'a transaction without a source cannot commit');
select throws_ok($$delete from public.transaction_sources where transaction_id = tests.id('a_sale'); set constraints all immediate; set constraints all deferred$$,
                 '23514', null, 'a transaction''s last source cannot be removed');

-- Invariant 6 (deferred): transfers are pairs.
select throws_ok($$select tests.new_txn('a', 'transfer', 'out', p_group => gen_random_uuid()); set constraints all immediate; set constraints all deferred$$,
                 '23514', null, 'a one-legged transfer cannot commit');
select throws_ok($$select tests.new_txn('a', 'transfer', 'out', 500, p_group => '00000000-0000-0000-0000-0000000000a1');
                   select tests.new_txn('a', 'transfer', 'in', 600, p_account => tests.id('a_cash'), p_group => '00000000-0000-0000-0000-0000000000a1');
                   set constraints all immediate; set constraints all deferred$$,
                 '23514', null, 'transfer legs have equal amounts');
select throws_ok($$select tests.new_txn('a', 'transfer', 'out', 500, p_group => '00000000-0000-0000-0000-0000000000a2');
                   select tests.new_txn('a', 'transfer', 'in', 500, p_group => '00000000-0000-0000-0000-0000000000a2');
                   set constraints all immediate; set constraints all deferred$$,
                 '23514', null, 'transfer legs are on different accounts');
select throws_ok($$select tests.new_txn('a', 'expense', 'out', p_group => gen_random_uuid())$$,
                 '23514', null, 'only a transfer has a transfer group');
select lives_ok($$select tests.new_txn('a', 'transfer', 'out', 500, p_group => '00000000-0000-0000-0000-0000000000a3');
                  select tests.new_txn('a', 'transfer', 'in', 500, p_account => tests.id('a_cash'), p_group => '00000000-0000-0000-0000-0000000000a3');
                  set constraints all immediate; set constraints all deferred$$,
                'a valid pair commits');

-- Invariant 1: no pointer into another tenant, even as the system.
select throws_ok($$select tests.new_txn('a', p_account => tests.id('b_mtn'))$$, '23503', null,
                 'a transaction cannot sit on another business''s account');
select throws_ok($$select tests.new_txn('a', p_category => tests.id('b_cat_fees'))$$, '23503', null,
                 'a transaction cannot use another business''s category');

-- Invariant 8: de-duplication keys (domain.md §7; the full key is tested in 060_dedup_key, ADR-0017).
select throws_ok($$insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at,
                                                    confidence_bp, status, extractor_version, prompt_version, external_ref)
                   values (tests.id('biz_a'), tests.id('a_mtn'), 'sale', 'in', 25000, 'UGX', now(), 5000, 'needs_review',
                           'x@1', 'none', 'FT-a-1')$$,
                 '23505', null, 'a provider reference is unique per account, direction and leg');
select lives_ok($$with t as (
                    insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at,
                                                     confidence_bp, status, extractor_version, prompt_version, external_ref)
                    values (tests.id('biz_a'), tests.id('a_cash'), 'sale', 'in', 25000, 'UGX', now(), 5000, 'needs_review',
                            'x@1', 'none', 'FT-a-1') returning id)
                  insert into public.transaction_sources (business_id, transaction_id, source_id, locator)
                  select tests.id('biz_a'), id, tests.id('a_src'), '{"page": 9, "line": 1}' from t$$,
                'the same reference may appear on another account');

-- Invariant 5: provenance columns are required.
select throws_ok($$insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, confidence_bp, status, extractor_version)
                   values (tests.id('biz_a'), tests.id('a_mtn'), 'expense', 'out', 1, 'UGX', now(), 5000, 'needs_review', 'x@1')$$,
                 '23502', null, 'every transaction records its prompt version');

select * from finish();
rollback;
