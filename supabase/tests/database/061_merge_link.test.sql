-- B16 · merge_transaction and link_transfer (domain.md §4, §7, §16.2, §16.5, §16.6; ADR-0017).
-- Calls run as service_role, the only role that may execute them (the extraction job, B20).
-- Deferred proof and pair checks are forced with `set constraints all immediate`, then set back.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

-- The real pack has own_transfer (packages/country-packs/ug/categories.json); the test pack doesn't.
insert into public.categories (business_id, code, name_en, allowed_kinds)
values (tests.id('biz_a'), 'own_transfer', 'Between my accounts', '{transfer}');
insert into _t select 'a_cat_own', id from public.categories where business_id = tests.id('biz_a') and code = 'own_transfer';

-- A forwarded SMS: the second source of the same movement.
insert into public.sources (business_id, kind, mime, received_via)
values (tests.id('biz_a'), 'sms_forward', 'text/plain', 'whatsapp');
insert into _t select 'a_sms', id from public.sources where business_id = tests.id('biz_a') and kind = 'sms_forward';

-- Merge fixture: the statement line (into) and the SMS row (from), both 7,000 out.
insert into _t select 'm_into', tests.new_txn('a', p_amount => 7000);
insert into _t select 'm_from', tests.new_txn('a', p_amount => 7000, p_with_source => false);
insert into public.transaction_sources (business_id, transaction_id, source_id, locator, excerpt)
values (tests.id('biz_a'), tests.id('m_from'), tests.id('a_sms'), '{"char_start": 0, "char_end": 40}', 'You have sent UGX 7,000');
insert into _t select 'm_other_amt', tests.new_txn('a', p_amount => 7001);
insert into _t select 'm_other_dir', tests.new_txn('a', 'expense', 'in', 7000);
insert into _t select 'm_dead',      tests.new_txn('a', p_amount => 7000);
insert into _t select 'm_b',         tests.new_txn('b', p_amount => 7000);

-- Implied-leg fixture: MTN → cash, with the cash leg implied; the real cash row arrives later.
insert into _t values ('g_implied', gen_random_uuid());
insert into _t select 'i_out', tests.new_txn('a', 'transfer', 'out', 40000, p_group => tests.id('g_implied'));
insert into _t select 'i_leg', tests.new_txn('a', 'transfer', 'in', 40000, p_account => tests.id('a_cash'),
                                            p_group => tests.id('g_implied'));
insert into _t select 'i_real', tests.new_txn('a', 'expense', 'in', 40000, p_account => tests.id('a_cash'));

-- Link fixture: an MTN out and a cash in with their own IDs (A11 + T01 shape).
insert into _t select 'l_out',  tests.new_txn('a', 'expense', 'out', 90000);
insert into _t select 'l_in',   tests.new_txn('a', 'sale', 'in', 90000, p_account => tests.id('a_cash'));
insert into _t select 'l_same', tests.new_txn('a', 'sale', 'in', 90000);
insert into _t select 'l_diff', tests.new_txn('a', 'sale', 'in', 90001, p_account => tests.id('a_cash'));

select plan(27);

-- Grants: only service_role may execute; the four member roles and anon may not.
select ok(not has_function_privilege('anon', 'public.merge_transaction(uuid,uuid,uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.merge_transaction(uuid,uuid,uuid)', 'execute')
          and not has_function_privilege('anon', 'public.link_transfer(uuid,uuid,uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.link_transfer(uuid,uuid,uuid)', 'execute'),
          'anon and authenticated cannot execute the wrappers');
select ok(has_function_privilege('service_role', 'public.merge_transaction(uuid,uuid,uuid)', 'execute')
          and has_function_privilege('service_role', 'public.link_transfer(uuid,uuid,uuid)', 'execute'),
          'service_role can execute the wrappers');

select tests.authenticate_as(tests.id('a_owner'));
select throws_ok($$select public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_into'))$$,
                 '42501', null, 'owner cannot merge');
select tests.authenticate_as(tests.id('a_staff'));
select throws_ok($$select public.link_transfer(tests.id('biz_a'), tests.id('l_out'), tests.id('l_in'))$$,
                 '42501', null, 'staff cannot link');
select tests.authenticate_as(tests.id('a_accountant'));
select throws_ok($$select public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_into'))$$,
                 '42501', null, 'accountant cannot merge');
select tests.authenticate_as(tests.id('a_viewer'));
select throws_ok($$select public.link_transfer(tests.id('biz_a'), tests.id('l_out'), tests.id('l_in'))$$,
                 '42501', null, 'sacco_viewer cannot link');
reset role;

set local role service_role;

-- merge_transaction: refusals first (nothing changes on a refusal).
select throws_ok($$select public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_from'))$$,
                 '22023', null, 'a row cannot merge into itself');
select throws_ok($$select public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_other_amt'))$$,
                 '22023', null, 'different amounts never merge (ADR-0017)');
select throws_ok($$select public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_other_dir'))$$,
                 '22023', null, 'different directions never merge');
select throws_ok($$select public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_b'))$$,
                 'P0002', null, 'another tenant''s row is not found (invariant 1)');
select throws_ok($$select public.merge_transaction(tests.id('biz_b'), tests.id('m_from'), tests.id('m_into'))$$,
                 'P0002', null, 'a business id that does not own the rows is refused (invariant 1)');

-- merge_transaction: the merge itself.
select is(public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_into')), tests.id('m_into'),
          'merge returns the target');
select is((select status::text || ' ' || (merged_into_id = tests.id('m_into'))::text
             from public.transactions where id = tests.id('m_from')), 'merged true',
          'the source row is merged into the target');
select is((select array_agg(source_id order by source_id) from public.transaction_sources where transaction_id = tests.id('m_into')),
          (select array_agg(x order by x) from unnest(array[tests.id('a_src'), tests.id('a_sms')]) x),
          'the target now cites both the statement and the SMS (invariant 5)');
select is((select count(*)::int from public.transaction_sources where transaction_id = tests.id('m_from')), 0,
          'the merged row keeps no proof of its own');
select is(public.merge_transaction(tests.id('biz_a'), tests.id('m_from'), tests.id('m_into')), tests.id('m_into'),
          'merging again is a no-op that returns the same target (invariant 8)');
select is((select count(*)::int from public.transaction_sources where transaction_id = tests.id('m_into')), 2,
          'and the proof is unchanged');
select throws_ok($$select public.merge_transaction(tests.id('biz_a'), tests.id('m_dead'), tests.id('m_from'))$$,
                 '22023', null, 'a merged row cannot be a target');
select lives_ok($$set constraints all immediate; set constraints all deferred$$, 'the merge passes the deferred checks');

-- merge_transaction: the real row replaces an implied transfer leg and takes over the group.
select is(public.merge_transaction(tests.id('biz_a'), tests.id('i_leg'), tests.id('i_real')), tests.id('i_real'),
          'the implied leg merges into the real row');
select is((select kind::text || ' ' || (transfer_group_id = tests.id('g_implied'))::text || ' ' || (category_id = tests.id('a_cat_own'))::text
             from public.transactions where id = tests.id('i_real')), 'transfer true true',
          'the real row takes over the group as an own transfer');
select lives_ok($$set constraints all immediate; set constraints all deferred$$, 'the group is still a valid pair (invariant 6)');

-- link_transfer.
select throws_ok($$select public.link_transfer(tests.id('biz_a'), tests.id('l_out'), tests.id('l_same'))$$,
                 '22023', null, 'two legs on the same account are not a transfer');
select throws_ok($$select public.link_transfer(tests.id('biz_a'), tests.id('l_out'), tests.id('l_diff'))$$,
                 '22023', null, 'legs with different amounts are not a transfer');
create temp table _g on commit drop as
  select public.link_transfer(tests.id('biz_a'), tests.id('l_out'), tests.id('l_in')) as g;
select is((select count(*)::int from public.transactions
            where id in (tests.id('l_out'), tests.id('l_in')) and kind = 'transfer'
              and transfer_group_id = (select g from _g) and category_id = tests.id('a_cat_own')), 2,
          'link puts both legs in one group as own transfers');
select is(public.link_transfer(tests.id('biz_a'), tests.id('l_out'), tests.id('l_in')), (select g from _g),
          'linking again is a no-op that returns the same group (invariant 8)');
select lives_ok($$set constraints all immediate; set constraints all deferred$$, 'the new pair passes the pair check (invariant 6)');

reset role;
select * from finish();
rollback;
