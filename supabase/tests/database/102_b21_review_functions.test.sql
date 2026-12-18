-- B21 · review functions: review_plan, review_next, review_answer, review_rule
-- (plans/B21-review-loop.md D2–D5, D8, D9, D11, D12; ADR-0019; SEC-07; invariants 1, 8, 9, 13).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(74);

-- ---------------------------------------------------------------- fence
create temp table _fns (sig text) on commit drop;
insert into _fns values
  ('public.review_plan(uuid, text)'), ('public.review_next(text)'), ('public.review_open(text)'),
  ('public.review_answer(text, uuid, text, uuid, text)'), ('public.review_rule(text, uuid, boolean, uuid)');
select ok(not exists (select 1 from _fns, (values ('anon'), ('authenticated')) r(role)
                       where has_function_privilege(r.role, sig, 'execute')),
  'anon and authenticated cannot execute any review wrapper');
select ok(not exists (select 1 from _fns where not has_function_privilege('service_role', sig, 'execute')),
  'service_role can execute every review wrapper');
select ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private'
     and p.proname in ('review_askable', 'review_plan', 'review_next', 'review_open', 'review_open_question', 'review_answer', 'review_rule')
     and (not p.prosecdef or p.proowner <> 'kitabo_definer'::regrole
          or not coalesce('search_path=""' = any (p.proconfig), false))
), 'the review functions are SECURITY DEFINER, owned by kitabo_definer, with an empty search_path');
select ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname like 'review\_%'
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
), 'anon and authenticated cannot call a private review function');
select ok(not has_function_privilege('service_role', 'private.review_open_question(text, uuid, uuid, text[])', 'execute')
          and not has_function_privilege('service_role', 'private.review_askable(public.transactions)', 'execute'),
  'service_role cannot call the inner helpers (only the four entry points its wrappers need)');
select ok(not has_table_privilege('kitabo_definer', 'public.transactions', 'delete')
          and not has_column_privilege('kitabo_definer', 'public.transactions', 'amount_minor', 'update')
          and not has_table_privilege('kitabo_definer', 'public.corrections', 'update'),
  'the definer role may change only status, kind and category of a transaction, and only add corrections');

-- ---------------------------------------------------------------- fixtures (as the test superuser)
-- r1 keeps A's books, r2 is another contact of A, rw is still choosing wallets in A, rb keeps B's.
insert into private.wa_contacts (wa_user_id) values ('UG.r1'), ('UG.r2'), ('UG.rw'), ('UG.rb');
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values
  ('UG.r1', 'first_upload', tests.id('biz_a'), tests.id('a_owner')),
  ('UG.r2', 'active',       tests.id('biz_a'), tests.id('a_staff')),
  ('UG.rw', 'wallets',      tests.id('biz_a'), tests.id('a_accountant')),
  ('UG.rb', 'active',       tests.id('biz_b'), tests.id('b_owner'));

create function pg_temp.inb(p_user text, p_key text) returns uuid language sql as $$
  insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
  values ('wamid.' || p_key, p_user, '1', 'text', '2026-12-17T08:00:00Z', '{}') returning id;
$$;

-- A: t1 expense (oldest), t2 sale in, t3 stock, f1 + f2 expense from the same counterparty, 8 more.
select tests.new_txn('a', 'expense', 'out', 8000000, p_category => tests.id('a_cat_fees'),
       p_counterparty => tests.id('a_cp'), p_occurred_at => '2026-03-01 09:00+03') as t1 \gset
select tests.new_txn('a', 'sale', 'in', 5000000, p_category => tests.id('a_cat_sales'),
       p_occurred_at => '2026-03-02 09:00+03') as t2 \gset
select tests.new_txn('a', 'stock_purchase', 'out', 700000, p_category => tests.id('a_cat_stock'),
       p_occurred_at => '2026-03-04 09:00+03') as t3 \gset
select tests.new_txn('a', 'expense', 'out', 120000, p_category => tests.id('a_cat_fees'),
       p_counterparty => tests.id('a_cp'), p_occurred_at => '2026-03-05 09:00+03') as f1 \gset
select tests.new_txn('a', 'expense', 'out', 130000, p_category => tests.id('a_cat_fees'),
       p_counterparty => tests.id('a_cp'), p_occurred_at => '2026-03-06 09:00+03') as f2 \gset
select tests.new_txn('a', p_occurred_at => '2026-03-10 09:00+03'::timestamptz + make_interval(days => g))
  from generate_series(1, 8) g;
-- Never asked: a row from a statement that didn't reconcile, and a sale paid out with no customer.
select tests.new_txn('a', p_occurred_at => '2026-02-01 09:00+03') as t_rec \gset
update public.transactions set confidence_signals = '{"hard_rules": ["reconciliation_failed"]}'
 where id = :'t_rec';
select tests.new_txn('a', 'sale', 'out', 1000, p_occurred_at => '2026-02-02 09:00+03') as t_saleout \gset
-- B: three expenses from B's counterparty.
select tests.new_txn('b', 'expense', 'out', 1000, p_category => tests.id('b_cat_fees'),
       p_counterparty => tests.id('b_cp'), p_occurred_at => '2026-03-01 09:00+03') as b1 \gset
select tests.new_txn('b', 'expense', 'out', 2000, p_category => tests.id('b_cat_fees'),
       p_counterparty => tests.id('b_cp'), p_occurred_at => '2026-03-02 09:00+03') as b2 \gset
select tests.new_txn('b', 'expense', 'out', 3000, p_category => tests.id('b_cat_fees'),
       p_counterparty => tests.id('b_cp'), p_occurred_at => '2026-03-03 09:00+03') as b3 \gset

-- ---------------------------------------------------------------- review_plan (D3, D12)
select is(public.review_plan(tests.id('biz_a'), 'UG.r1'), 10, 'review_plan queues at most 10 questions');
select is(public.review_plan(tests.id('biz_a'), 'UG.r1'), 10, 'a rerun expires the queued ones and queues 10 again');
select is((select count(*)::int from private.review_questions where wa_user_id = 'UG.r1' and state = 'queued'), 10,
  'after a rerun the contact still has exactly 10 live questions');
select is((select count(*)::int from private.review_questions
            where transaction_id in (:'t_rec', :'t_saleout', tests.id('a_fee'))), 0,
  'no question for an unreconciled row, a sale paid out without a customer, or a fee leg (D4)');
select throws_ok(format('select public.review_plan(%L, %L)', tests.id('biz_b'), 'UG.r1'), '42501', null,
  'review_plan refuses a business the contact does not keep');
select throws_ok(format('select public.review_plan(%L, %L)', tests.id('biz_a'), 'UG.rw'), '42501', null,
  'review_plan refuses a contact still in onboarding');
select is(public.review_plan(tests.id('biz_b'), 'UG.rb'), 3, 'B gets its own questions');

-- ---------------------------------------------------------------- review_next
select public.review_next('UG.r1') as n1 \gset
select is((:'n1'::jsonb) ->> 'step', 'guess', 'review_next asks the guess step');
select is(((:'n1'::jsonb) ->> 'question_id')::uuid,
          (select id from private.review_questions where transaction_id = :'t1' and state = 'asked'),
  'review_next asks about the oldest row');
select is((:'n1'::jsonb) ->> 'amount_minor', '8000000', 'the amount crosses JSON as a string (V37)');
select is((:'n1'::jsonb) -> 'guess', '{"kind": "expense", "category_code": "mm_charges"}'::jsonb,
  'the question carries the guess: kind + category code');
select is((:'n1'::jsonb) ->> 'counterparty',
          (select display_name from public.counterparties where id = tests.id('a_cp')),
  'the question names the counterparty by its stored display name');
select is(public.review_next('UG.r1') ->> 'question_id', (:'n1'::jsonb) ->> 'question_id',
  'a second review_next returns the same asked question (a retried send)');
select is((select count(*)::int from private.review_questions where wa_user_id = 'UG.r1' and state = 'asked'), 1,
  'one asked question per contact');
select is(public.review_open('UG.r1'), jsonb_build_object('question_id', (:'n1'::jsonb) ->> 'question_id', 'step', 'guess', 'direction', 'out'),
  'review_open names the asked question, its step and direction (D10)');
select is(public.review_open('UG.r2'), null, 'review_open has nothing for another contact of the same business');
select is((select count(*)::int from private.review_questions where wa_user_id = 'UG.r1' and state = 'asked'), 1,
  'review_open asks nothing new');
select is(public.review_next('UG.rw'), null, 'review_next has nothing for a contact in onboarding');
select ((:'n1'::jsonb) ->> 'question_id')::uuid as q1 \gset
select (public.review_next('UG.rb') ->> 'question_id')::uuid as qb1 \gset

-- ---------------------------------------------------------------- SEC-07: refusals change nothing
select pg_temp.inb('UG.rb', 'X1') as x1 \gset
select is(public.review_answer('UG.rb', :'q1', 'y', :'x1', null) ->> 'result', 'foreign',
  'SEC-07: a contact of another business tapping A''s question id gets "foreign"');
select pg_temp.inb('UG.r2', 'X2') as x2 \gset
select is(public.review_answer('UG.r2', :'q1', 'y', :'x2', null) ->> 'result', 'foreign',
  'SEC-07: another contact of the same business gets "foreign"');
select pg_temp.inb('UG.r1', 'X3') as x3 \gset
select is(public.review_answer('UG.r1', :'qb1', 'y', :'x3', null) ->> 'result', 'foreign',
  'SEC-07: A''s contact tapping B''s question id gets "foreign"');
-- The business check on its own (the contact matches): the contact moved to business B after
-- being asked A's question. Only `question.business <> onboarding.business` stops the tap.
update private.wa_onboarding set business_id = tests.id('biz_b') where wa_user_id = 'UG.r1';
select is(public.review_answer('UG.r1', :'q1', 'y', :'x3', null) ->> 'result', 'foreign',
  'SEC-07: the contact''s own question for a business it no longer belongs to gets "foreign"');
update private.wa_onboarding set business_id = tests.id('biz_a') where wa_user_id = 'UG.r1';
select is((select status::text from public.transactions where id = :'t1'), 'needs_review',
  'SEC-07: and the row still needs review');
select throws_ok(format('select public.review_answer(%L, %L, %L, %L, null)', 'UG.r1', :'q1', 'y', :'x1'),
  '42501', null, 'SEC-07: an inbound message of another contact is refused');
select is(public.review_answer('UG.r1', :'q1', 'k:sale', :'x3', 'sales') ->> 'result', 'stale',
  'a step-2 answer on a guess-step question is stale');
select is(public.review_rule('UG.r1', :'q1', true, :'x3') ->> 'result', 'stale',
  'a rule answer on a guess-step question is stale');
select is(public.review_answer('UG.r1',
            (select id from private.review_questions where transaction_id = :'t2' and state = 'queued'),
            'y', :'x3', null) ->> 'result', 'stale',
  'a queued question that was never sent is stale');
select is(public.review_answer('UG.r1', gen_random_uuid(), 'y', :'x3', null) ->> 'result', 'foreign',
  'an unknown question id is "foreign"');
select throws_ok(format('select public.review_answer(%L, %L, %L, %L, null)', 'UG.r1', :'q1', 'yes', :'x3'),
  '22023', null, 'an action outside y|x|c|k:<kind> is refused');
select is((select status::text from public.transactions where id = :'t1'), 'needs_review',
  'after every refusal the row still needs review');
select is((select count(*)::int from public.corrections where business_id in (tests.id('biz_a'), tests.id('biz_b'))),
  0, 'after every refusal no correction was written');

-- ---------------------------------------------------------------- [Yes]
select pg_temp.inb('UG.r1', 'M1') as m1 \gset
select is(public.review_answer('UG.r1', :'q1', 'y', :'m1', null),
          '{"result": "confirmed", "kind": "expense", "category_code": "mm_charges"}'::jsonb,
  '[Yes] confirms the guess');
select is((select status::text from public.transactions where id = :'t1'), 'confirmed', 'the row is confirmed');
select results_eq(
  format($$ select answer, before_kind::text, after_kind::text, after_category_id, counterparty_id, answered_by
              from public.corrections where transaction_id = %L $$, :'t1'),
  format($$ values ('confirmed', 'expense', 'expense', %L::uuid, %L::uuid, %L::uuid) $$,
         tests.id('a_cat_fees'), tests.id('a_cp'), tests.id('a_owner')),
  'a corrections row records the answer, the counterparty and who answered');
select results_eq(
  format($$ select actor_kind, actor_id, after ->> 'status', after ->> 'answer' from public.audit_log
             where entity_id = %L and action = 'transaction.reviewed' $$, :'t1'),
  format($$ values ('user', %L::uuid, 'confirmed', 'confirmed') $$, tests.id('a_owner')),
  'audit_log records transaction.reviewed by the contact''s profile (D11)');
select ok(exists (select 1 from public.audit_log where entity_id = :'t1'::text and action = 'transaction.updated'),
  'the status change went through the transactions triggers (audit trigger fired)');
select is(public.review_answer('UG.r1', :'q1', 'y', :'m1', null) ->> 'replay', 'true',
  'a replay of the same message returns the stored result');
select is((select count(*)::int from public.corrections where transaction_id = :'t1'), 1,
  'the replay wrote no second correction');
select pg_temp.inb('UG.r1', 'M1b') as m1b \gset
select is(public.review_answer('UG.r1', :'q1', 'y', :'m1b', null) ->> 'result', 'stale',
  'a new tap on an answered question is stale (D9)');

-- ---------------------------------------------------------------- [No, change] → kind
select (public.review_next('UG.r1') ->> 'question_id')::uuid as q2 \gset
select is((select transaction_id from private.review_questions where id = :'q2'), :'t2'::uuid,
  'after an answer the next question is the next oldest row');
select pg_temp.inb('UG.r1', 'M2') as m2 \gset
select is(public.review_answer('UG.r1', :'q2', 'c', :'m2', null) ->> 'result', 'change',
  '[No, change] moves the question to step 2');
select is(public.review_answer('UG.r1', :'q2', 'c', :'m2', null) ->> 'replay', 'true',
  'a replay of the change tap is not read as a wrong-step tap');
select is(public.review_next('UG.r1') ->> 'step', 'change', 'review_next re-asks the same question at step 2');
select pg_temp.inb('UG.r1', 'M3') as m3 \gset
select throws_ok(format('select public.review_answer(%L, %L, %L, %L, %L)', 'UG.r1', :'q2', 'k:stock_purchase', :'m3', 'stock'),
  '22023', null, 'a money-out kind is refused for money in');
select throws_ok(format('select public.review_answer(%L, %L, %L, %L, %L)', 'UG.r1', :'q2', 'k:loan_in', :'m3', 'sales'),
  '22023', null, 'a category that does not take the kind is refused');
select is(public.review_answer('UG.r1', :'q2', 'y', :'m3', null) ->> 'result', 'stale',
  'a guess-step tap on a step-2 question is stale');
select pg_temp.inb('UG.r1', 'M4') as m4 \gset
select is(public.review_answer('UG.r1', :'q2', 'k:sale', :'m4', 'sales') ->> 'result', 'changed',
  'a step-2 kind confirms the row with that kind');
select results_eq(format($$ select status::text, kind::text, category_id from public.transactions where id = %L $$, :'t2'),
  format($$ values ('confirmed', 'sale', %L::uuid) $$, tests.id('a_cat_sales')),
  'the row takes the kind and its pack-default category');

-- ---------------------------------------------------------------- a row no longer needs_review
select (public.review_next('UG.r1') ->> 'question_id')::uuid as q3 \gset
update public.transactions set status = 'confirmed' where id = :'t3';
select pg_temp.inb('UG.r1', 'M5') as m5 \gset
select is(public.review_answer('UG.r1', :'q3', 'y', :'m5', null) ->> 'result', 'stale',
  'SEC-07: a row confirmed elsewhere (web) is stale');
select is((select state from private.review_questions where id = :'q3'), 'expired', 'its question is expired');
select is((select count(*)::int from public.corrections where transaction_id = :'t3'), 0, 'and no correction is written');

-- ---------------------------------------------------------------- 2nd same answer → rule offer (D2, D5)
select (public.review_next('UG.r1') ->> 'question_id')::uuid as q4 \gset
select is((select transaction_id from private.review_questions where id = :'q4'), :'f1'::uuid,
  'a row confirmed elsewhere is skipped: the next question is f1');
select pg_temp.inb('UG.r1', 'M6') as m6 \gset
select public.review_answer('UG.r1', :'q4', 'y', :'m6', null) as a4 \gset
select is((:'a4'::jsonb) ->> 'offer_rule', 'true',
  'the 2nd answer ending in the same kind + category for one counterparty offers a rule');
select is((select count(*)::int from public.categorization_rules where business_id = tests.id('biz_a') and created_from_correction_id is not null), 0,
  'an offer alone creates no rule');
select is(public.review_next('UG.r1') ->> 'step', 'rule', 'the next question is the rule question');
select ((:'a4'::jsonb) ->> 'rule_question_id')::uuid as rq \gset
select pg_temp.inb('UG.r1', 'M7') as m7 \gset
select is(public.review_answer('UG.r1', :'rq', 'y', :'m7', null) ->> 'result', 'stale',
  'a guess-step answer on the rule question is stale');
select pg_temp.inb('UG.r1', 'M8') as m8 \gset
select is(public.review_rule('UG.r1', :'rq', true, :'m8') ->> 'result', 'rule_created', '[Yes] creates the rule');
select results_eq(
  format($$ select match, set_kind::text, set_category_id, created_by from public.categorization_rules
             where business_id = %L and created_from_correction_id = (select id from public.corrections where transaction_id = %L) $$,
         tests.id('biz_a'), :'f1'),
  format($$ values (jsonb_build_object('counterparty_hash', (select phone_hash from public.counterparties where id = %L)),
                    'expense', %L::uuid, %L::uuid) $$, tests.id('a_cp'), tests.id('a_cat_fees'), tests.id('a_owner')),
  'the rule matches the counterparty key and sets kind + category, linked to its correction');
select is((select count(*)::int from public.audit_log where business_id = tests.id('biz_a')
            and action = 'categorization_rule.created' and actor_kind = 'user'), 1,
  'audit_log records categorization_rule.created');
select is(public.review_rule('UG.r1', :'rq', true, :'m8') ->> 'replay', 'true', 'a replay of the rule tap returns the stored result');
select is((select count(*)::int from public.categorization_rules where business_id = tests.id('biz_a')), 2,
  'the replay made no second rule (fixture rule + 1)');
select (public.review_next('UG.r1') ->> 'question_id')::uuid as q5 \gset
select pg_temp.inb('UG.r1', 'M9') as m9 \gset
select ok(not (public.review_answer('UG.r1', :'q5', 'y', :'m9', null) ? 'offer_rule'),
  'no second offer once a rule exists for the counterparty');

-- ---------------------------------------------------------------- B: [No] to the rule → never again
select pg_temp.inb('UG.rb', 'B1') as bm1 \gset
select public.review_answer('UG.rb', :'qb1', 'y', :'bm1', null);
select (public.review_next('UG.rb') ->> 'question_id')::uuid as qb2 \gset
select pg_temp.inb('UG.rb', 'B2') as bm2 \gset
select ((public.review_answer('UG.rb', :'qb2', 'y', :'bm2', null)) ->> 'rule_question_id')::uuid as rqb \gset
select pg_temp.inb('UG.rb', 'B3') as bm3 \gset
select is(public.review_rule('UG.rb', :'rqb', false, :'bm3') ->> 'result', 'rule_declined', '[No] declines the rule');
select is((select count(*)::int from public.categorization_rules where business_id = tests.id('biz_b')), 1,
  'no rule without a yes (fixture rule only)');
select (public.review_next('UG.rb') ->> 'question_id')::uuid as qb3 \gset
select pg_temp.inb('UG.rb', 'B4') as bm4 \gset
select ok(not (public.review_answer('UG.rb', :'qb3', 'y', :'bm4', null) ? 'offer_rule'),
  'after a decline the same counterparty and choice is never offered again');
select is(public.review_next('UG.rb'), null, 'review_next returns null when nothing is left');

-- ---------------------------------------------------------------- [Not mine]
select (public.review_next('UG.r1') ->> 'question_id')::uuid as q6 \gset
select pg_temp.inb('UG.r1', 'M10') as m10 \gset
select is(public.review_answer('UG.r1', :'q6', 'x', :'m10', null) ->> 'result', 'rejected', '[Not mine] rejects the row');
select results_eq(
  format($$ select t.status::text, c.after_kind is null from public.transactions t
              join public.corrections c on c.transaction_id = t.id
             where t.id = (select transaction_id from private.review_questions where id = %L) $$, :'q6'),
  $$ values ('rejected', true) $$,
  'the row is rejected and the correction has no after kind');

select * from finish();
rollback;
