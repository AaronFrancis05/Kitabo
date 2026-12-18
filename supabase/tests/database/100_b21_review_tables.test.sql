-- B21 · review tables: corrections (4 roles × select/insert/update/delete × own/other tenant),
-- review_questions fence, counterparty name keys, rule ↔ correction link
-- (plans/B21-review-loop.md D6, D7; ADR-0018, ADR-0019; SEC-13; invariants 1, 13).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

-- One correction per tenant (system path, as the review functions will write them).
do $$
declare
  v_t  text;
  v_id uuid;
begin
  foreach v_t in array array['a', 'b'] loop
    insert into public.corrections (business_id, transaction_id, counterparty_id, answer, before_kind,
                                    before_category_id, after_kind, after_category_id, answered_by)
    values (tests.id('biz_' || v_t), tests.id(v_t || '_fee'), tests.id(v_t || '_cp'), 'changed', 'fee',
            tests.id(v_t || '_cat_fees'), 'expense', tests.id(v_t || '_cat_fees'), tests.id(v_t || '_owner'))
    returning id into v_id;
    insert into _t values (v_t || '_corr', v_id);
  end loop;
end;
$$;

select plan(58);

-- ---------------------------------------------------------------- corrections: RLS matrix
--                    table          op        tenant  owner/staff/accountant/viewer
select tests.matrix('corrections', 'select', 'A', 'YNYN', $$select 1 from public.corrections where business_id = {biz}$$);
select tests.matrix('corrections', 'select', 'B', 'NNNN', $$select 1 from public.corrections where business_id = {biz}$$);
select tests.matrix('corrections', 'insert', 'A', 'NNNN',
  $$insert into public.corrections (business_id, transaction_id, answer, before_kind) select {biz}, id, 'rejected', kind from public.transactions where business_id = {biz} limit 1$$);
select tests.matrix('corrections', 'insert', 'B', 'NNNN',
  $$insert into public.corrections (business_id, transaction_id, answer, before_kind) select {biz}, id, 'rejected', kind from public.transactions where business_id = {biz} limit 1$$);
select tests.matrix('corrections', 'update', 'A', 'NNNN', $$update public.corrections set answer = 'rejected', after_kind = null, after_category_id = null where business_id = {biz}$$);
select tests.matrix('corrections', 'update', 'B', 'NNNN', $$update public.corrections set answer = 'rejected', after_kind = null, after_category_id = null where business_id = {biz}$$);
select tests.matrix('corrections', 'delete', 'A', 'NNNN', $$delete from public.corrections where business_id = {biz}$$);
select tests.matrix('corrections', 'delete', 'B', 'NNNN', $$delete from public.corrections where business_id = {biz}$$);

select ok((select relrowsecurity from pg_class where oid = 'public.corrections'::regclass), 'RLS is on for corrections');
select is(tests.attempt_as('anon', 'A', $$select 1 from public.corrections$$), 'denied', 'anon reads no corrections');

-- ---------------------------------------------------------------- corrections: shape
select throws_ok($$insert into public.corrections (business_id, transaction_id, answer, before_kind)
                   values (tests.id('biz_a'), tests.id('b_fee'), 'rejected', 'fee')$$,
                 '23503', null, 'a correction cannot point at another tenant''s transaction');
select throws_ok($$insert into public.corrections (business_id, transaction_id, answer, before_kind, after_kind)
                   values (tests.id('biz_a'), tests.id('a_fee'), 'rejected', 'fee', 'expense')$$,
                 '23514', null, 'a rejection records no after kind');
select throws_ok($$insert into public.corrections (business_id, transaction_id, answer, before_kind)
                   values (tests.id('biz_a'), tests.id('a_fee'), 'confirmed', 'fee')$$,
                 '23514', null, 'a confirmation records the kind it ended with');
select throws_ok($$insert into public.corrections (business_id, transaction_id, answer, before_kind, channel)
                   values (tests.id('biz_a'), tests.id('a_fee'), 'rejected', 'fee', 'sms')$$,
                 '23514', null, 'channel is whatsapp only (B21)');

-- ---------------------------------------------------------------- counterparties.name_key (D6)
select lives_ok($$insert into public.counterparties (business_id, display_name, name_key)
                  values (tests.id('biz_a'), 'Nakato', repeat('ab', 32))$$,
                'a counterparty may be keyed by name alone');
select throws_ok($$insert into public.counterparties (business_id, display_name, name_key)
                   values (tests.id('biz_a'), 'NAKATO', repeat('ab', 32))$$,
                 '23505', null, 'one counterparty per name key within a business');
select lives_ok($$insert into public.counterparties (business_id, display_name, name_key)
                  values (tests.id('biz_b'), 'Nakato', repeat('ab', 32))$$,
                'the same name key may be a counterparty of another business');
select throws_ok($$insert into public.counterparties (business_id, display_name) values (tests.id('biz_a'), 'Nobody')$$,
                 '23514', null, 'a counterparty has a phone hash or a name key');
select throws_ok($$insert into public.counterparties (business_id, display_name, name_key)
                   values (tests.id('biz_a'), 'Bad', 'not-hex')$$,
                 '23514', null, 'a name key is 64 hex characters');
select is(tests.attempt_as('a_owner', 'A', $$update public.counterparties set name_key = repeat('cd', 32) where business_id = {biz}$$),
          'denied', 'nobody rewrites a counterparty''s name key (column grant)');

-- ---------------------------------------------------------------- categorization_rules
select lives_ok($$insert into public.categorization_rules (business_id, match, set_kind, set_category_id, created_from_correction_id)
                  values (tests.id('biz_a'), '{"counterparty_hash": "cp-new"}', 'expense', tests.id('a_cat_fees'), tests.id('a_corr'))$$,
                'a rule remembers the correction that created it');
select throws_ok($$insert into public.categorization_rules (business_id, match, set_kind, set_category_id, created_from_correction_id)
                   values (tests.id('biz_a'), '{"counterparty_hash": "cp-x"}', 'expense', tests.id('a_cat_fees'), tests.id('b_corr'))$$,
                 '23503', null, 'a rule cannot cite another tenant''s correction');
select throws_ok($$insert into public.categorization_rules (business_id, match, set_kind, set_category_id)
                   values (tests.id('biz_a'), '{"counterparty_hash": "cp-new"}', 'sale', tests.id('a_cat_sales'))$$,
                 '23505', null, 'one counterparty-only rule per counterparty (rule-insert race)');
select lives_ok($$insert into public.categorization_rules (business_id, match, set_kind, set_category_id)
                  values (tests.id('biz_a'), '{"counterparty_hash": "cp-new", "direction": "in"}', 'sale', tests.id('a_cat_sales'))$$,
                'a narrower rule for the same counterparty is still allowed');
select is(tests.attempt_as('a_owner', 'A',
            $$insert into public.categorization_rules (business_id, match, set_kind, created_by, created_from_correction_id)
              values ({biz}, '{"counterparty_hash": "cp-y"}', 'expense', {me}, null)$$),
          'denied', 'members cannot set created_from_correction_id (column grant)');

-- ---------------------------------------------------------------- private.review_questions fence
select ok((select relrowsecurity from pg_class where oid = 'private.review_questions'::regclass), 'RLS is on for review_questions');
select is((select count(*)::int from pg_policy where polrelid = 'private.review_questions'::regclass), 0,
          'review_questions has no policy (deny-all)');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
   where has_table_privilege(r.role, 'private.review_questions', p.priv)
), 'anon, authenticated and service_role have no privilege on review_questions');

-- Shape: one asked per contact, one live question per transaction, a rule step cites its correction.
insert into private.wa_contacts (wa_user_id) values ('UG.rq1');
insert into private.review_questions (business_id, wa_user_id, transaction_id, step, state, guess, asked_at)
values (tests.id('biz_a'), 'UG.rq1', tests.id('a_fee'), 'guess', 'asked', '{"kind": "fee"}', now());
select throws_ok($$insert into private.review_questions (business_id, wa_user_id, transaction_id, step, state, guess, asked_at)
                   values (tests.id('biz_a'), 'UG.rq1', tests.id('a_sale'), 'guess', 'asked', '{}', now())$$,
                 '23505', null, 'at most one asked question per contact');
select throws_ok($$insert into private.review_questions (business_id, wa_user_id, transaction_id, step, guess)
                   values (tests.id('biz_a'), 'UG.rq1', tests.id('a_fee'), 'guess', '{}')$$,
                 '23505', null, 'at most one live question per transaction');
select throws_ok($$insert into private.review_questions (business_id, wa_user_id, transaction_id, step, guess)
                   values (tests.id('biz_a'), 'UG.rq1', tests.id('a_sale'), 'rule', '{}')$$,
                 '23514', null, 'a rule question cites the correction that prompted it');
select throws_ok($$insert into private.review_questions (business_id, wa_user_id, transaction_id, step, state, guess)
                   values (tests.id('biz_a'), 'UG.rq1', tests.id('a_sale'), 'guess', 'answered', '{}')$$,
                 '23514', null, 'an answered question has an answer time');
select throws_ok($$insert into private.review_questions (business_id, wa_user_id, transaction_id, step, guess)
                   values (tests.id('biz_a'), 'UG.rq1', tests.id('a_sale'), 'ask', '{}')$$,
                 '23514', null, 'step is guess, change or rule');
select throws_ok($$insert into private.review_questions (business_id, wa_user_id, transaction_id, step, guess, answer)
                   values (tests.id('biz_a'), 'UG.rq1', tests.id('a_sale'), 'guess', '{}', 'DROP TABLE')$$,
                 '23514', null, 'an answer is a short lowercase code');

select * from finish();
rollback;
