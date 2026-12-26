-- B25 · monthly reports: the fence, 4 roles × 4 operations × 2 shops on both tables and the bucket, report_facts,
-- the report's and the comment's states, who may ask on WhatsApp, and a statement's starting balance
-- (ADR-0051, flows §15, domain.md §3 and §10; SEC-13, SEC-26, SEC-30; invariants 1, 3, 5, 6, 8, 9, 10).
-- tests.seed_books() puts these on 3 March 2026 in each shop: a confirmed sale of 25,000 at 09:00, and at 10:00 a
-- fee of 3,500 that waits and a confirmed transfer of 200,000 from MTN to cash.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(191);

-- ================================================================ fence
create temp table _fns (name text) on commit drop;
insert into _fns values ('report_facts'), ('report_begin'), ('report_ready'), ('report_sender'),
                        ('report_comment_begin'), ('report_comment_submitted'), ('report_comment_finish');
select is((select count(*)::int from pg_proc p join _fns f on f.name = p.proname where p.pronamespace = 'private'::regnamespace), 7, 'the 7 private functions exist once each');
select ok((select bool_and(p.proowner = 'kitabo_definer'::regrole and p.prosecdef and coalesce('search_path=""' = any (p.proconfig), false))
             from pg_proc p join _fns f on f.name = p.proname where p.pronamespace = 'private'::regnamespace),
  'owned by kitabo_definer, SECURITY DEFINER, empty search_path');
select ok(not exists (select 1 from pg_proc p join _fns f on f.name = p.proname, (values ('anon'), ('authenticated')) r(role)
                       where has_function_privilege(r.role, p.oid, 'execute')), 'anon and authenticated cannot execute them, nor a wrapper');
select is((select count(*)::int from pg_proc p join _fns f on f.name = p.proname
            where p.pronamespace = 'public'::regnamespace and not p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')), 7,
  'service_role has the 7 invoker wrappers');
select is((select count(*)::int from cron.job where command like '%report%'), 0, 'no cron job: the comment ships switched off (ADR-0051)');

-- ================================================================ RLS on both tables (SEC-13)
\set h1 'repeat(''a'', 64)'
\set h2 'repeat(''b'', 64)'
select private.report_begin(tests.id('biz_a'), 'monthly', '2026-03-01', '2026-03-31', :h1, '{"profit": "1"}', 'd@1', 'l@1') ->> 'id' as ra \gset
select private.report_begin(tests.id('biz_b'), 'monthly', '2026-03-01', '2026-03-31', :h1, '{"profit": "1"}', 'd@1', 'l@1') ->> 'id' as rb \gset
select private.report_comment_begin(tests.id('biz_a'), '2026-02-01', :h1, 'p@1'), private.report_comment_begin(tests.id('biz_b'), '2026-02-01', :h1, 'p@1');
--                    table              op        tenant  owner/staff/accountant/viewer
select tests.matrix('reports', 'select', 'A', 'YNYN', $$select 1 from public.reports where business_id = {biz}$$);
select tests.matrix('reports', 'select', 'B', 'NNNN', $$select 1 from public.reports where business_id = {biz}$$);
select tests.matrix('reports', 'insert', t, 'NNNN', $$insert into public.reports (business_id, type, period_start, period_end, figures, inputs_hash, domain_version, layout_version)
  values ({biz}, 'monthly', '2026-04-01', '2026-04-30', '{}', repeat('c', 64), 'd', 'l')$$) from (values ('A'), ('B')) v(t);
select tests.matrix('reports', 'update', t, 'NNNN', $$update public.reports set figures = '{}' where business_id = {biz}$$) from (values ('A'), ('B')) v(t);
select tests.matrix('reports', 'delete', t, 'NNNN', $$delete from public.reports where business_id = {biz}$$) from (values ('A'), ('B')) v(t);
select tests.matrix('report_comments', 'select', 'A', 'YNYN', $$select 1 from public.report_comments where business_id = {biz}$$);
select tests.matrix('report_comments', 'select', 'B', 'NNNN', $$select 1 from public.report_comments where business_id = {biz}$$);
select tests.matrix('report_comments', 'insert', t, 'NNNN', $$insert into public.report_comments (business_id, month_start, facts_hash, prompt_version)
  values ({biz}, '2026-04-01', repeat('c', 64), 'p')$$) from (values ('A'), ('B')) v(t);
select tests.matrix('report_comments', 'update', t, 'NNNN', $$update public.report_comments set status = 'failed' where business_id = {biz}$$) from (values ('A'), ('B')) v(t);
select tests.matrix('report_comments', 'delete', t, 'NNNN', $$delete from public.report_comments where business_id = {biz}$$) from (values ('A'), ('B')) v(t);
select is(tests.attempt_as('anon', 'A', q), 'denied', 'anon: ' || q) from (values ('select 1 from public.reports'), ('select 1 from public.report_comments')) v(q);
select is(tests.attempt_as('service', 'A', $$update public.reports set figures = '{}'$$), 'denied', 'service_role cannot write a report around the functions');
select is(tests.attempt_as('service', 'A', $$update public.report_comments set status = 'failed'$$), 'denied', 'nor a comment');

-- ================================================================ the bucket (SEC-30)
insert into storage.objects (bucket_id, name) values
  ('reports', tests.id('biz_a') || '/' || gen_random_uuid() || '.pdf'), ('reports', tests.id('biz_b') || '/' || gen_random_uuid() || '.pdf'),
  ('reports', 'not-a-uuid/' || gen_random_uuid() || '.pdf');
select is((select public from storage.buckets where id = 'reports'), false, 'the reports bucket is private');
select tests.matrix('storage reports', 'select', 'A', 'YNYN', $$select 1 from storage.objects where bucket_id = 'reports' and name like {biz} || '/%'$$);
select tests.matrix('storage reports', 'select', 'B', 'NNNN', $$select 1 from storage.objects where bucket_id = 'reports' and name like {biz} || '/%'$$);
select tests.matrix('storage reports', 'insert', t, 'NNNN', $$insert into storage.objects (bucket_id, name) values ('reports', {biz} || '/' || gen_random_uuid())$$) from (values ('A'), ('B')) v(t);
select tests.matrix('storage reports', 'update', t, 'NNNN', $$update storage.objects set metadata = '{}' where bucket_id = 'reports' and name like {biz} || '/%'$$) from (values ('A'), ('B')) v(t);
select tests.matrix('storage reports', 'delete', t, 'NNNN', $$delete from storage.objects where bucket_id = 'reports' and name like {biz} || '/%'$$) from (values ('A'), ('B')) v(t);
select is(tests.attempt_as('a_owner', 'A', $$select 1 from storage.objects where bucket_id = 'reports' and name like 'not-a-uuid/%'$$), 'denied', 'an object outside a shop''s folder is invisible');

-- ================================================================ the report's states (flows §15, invariants 8, 9)
select is((select status from public.reports where id = :'ra'), 'rendering', 'a new row is rendering, with no file');
select is(private.report_begin(tests.id('biz_a'), 'monthly', '2026-03-01', '2026-03-31', :h1, '{"profit": "2"}', 'd@2', 'l@1') ->> 'id', :'ra', 'the same inputs: the same row');
select is((select figures from public.reports where id = :'ra'), '{"profit": "1"}'::jsonb, 'and its figures stay as they were');
select isnt(private.report_begin(tests.id('biz_a'), 'monthly', '2026-03-01', '2026-03-31', :h2, '{"profit": "2"}', 'd@1', 'l@1') ->> 'id', :'ra', 'other inputs: a new row');
select isnt(private.report_begin(tests.id('biz_a'), 'monthly', '2026-03-01', '2026-03-20', :h1, '{"profit": "1"}', 'd@1', 'l@1') ->> 'id', :'ra', 'the month so far: its own row');
select is((select count(*)::int from public.reports where business_id = tests.id('biz_a')), 3, 'three snapshots, none replaced');
select throws_ok(format($$ select private.report_ready(%L, %L) $$, tests.id('biz_b'), :'ra'), 'P0002', null, 'another shop cannot finish it');
select private.report_ready(tests.id('biz_a'), :'ra') as ready1 \gset
select is(:'ready1'::jsonb ->> 'status', 'ready', 'rendering → ready');
select is(:'ready1'::jsonb ->> 'storage_path', tests.id('biz_a') || '/' || :'ra' || '.pdf', 'with the path built from the row');
select is(private.report_ready(tests.id('biz_a'), :'ra'), :'ready1'::jsonb, 'again: the same row, nothing changed');
select is(private.report_begin(tests.id('biz_a'), 'monthly', '2026-03-01', '2026-03-31', :h1, '{}', 'd@1', 'l@1') ->> 'status', 'ready', 'asking again returns the ready row');
select throws_ok(format($$ select private.report_begin(%L, 'monthly', %L, %L, repeat('d', 64), '{}', 'd', 'l') $$, tests.id('biz_a'), s, e), '23514', null, n)
  from (values ('2026-03-02', '2026-03-31', 'a report that starts on the 2nd: refused'), ('2026-03-01', '2026-04-01', 'two months: refused'), ('2026-03-01', '2026-02-28', 'an end before the start: refused')) v(s, e, n);
select throws_ok(format($$ select private.report_begin(%L, 'tax', '2026-03-01', '2026-03-31', repeat('d', 64), '{}', 'd', 'l') $$, tests.id('biz_a')), '23514', null, 'another type: refused');

-- ================================================================ the comment's states (flows §15, ADR-0051)
create function pg_temp.cs(p_month date default '2026-02-01') returns text language sql as $$
  select status from public.report_comments where business_id = tests.id('biz_a') and month_start = p_month; $$;
select is(pg_temp.cs(), 'submitting', 'a claimed month is submitting');
select is(private.report_comment_begin(tests.id('biz_a'), '2026-02-01', :h2, 'p@2') ->> 'facts_hash', :h1, 'a second claim changes nothing');
select is(private.report_comment_finish(tests.id('biz_a'), '2026-02-01', 'ready', '["You earned {profit}."]'), false, 'submitting → ready: refused');
select is(private.report_comment_finish(tests.id('biz_a'), '2026-02-01', 'rejected', null), false, 'submitting → rejected: refused');
select throws_ok(format($$ select private.report_comment_submitted(%L, '2026-02-01', null) $$, tests.id('biz_a')), '22023', null, 'submitted needs a batch id');
select is(private.report_comment_submitted(tests.id('biz_a'), '2026-02-01', 'batch_1'), true, 'submitting → submitted');
select is(private.report_comment_submitted(tests.id('biz_a'), '2026-02-01', 'batch_2'), false, 'a second batch is not saved');
select is((select batch_id from public.report_comments where business_id = tests.id('biz_a')), 'batch_1', 'the first one stays');
select throws_ok(format($$ select private.report_comment_finish(%L, '2026-02-01', %L, %L::jsonb) $$, tests.id('biz_a'), s, j), c, null, n)
  from (values ('ready', null, '22023', 'ready without sentences'), ('failed', '["x"]', '22023', 'failed with sentences'), ('submitted', null, '22023', 'back to submitted'),
               ('ready', '["You earned 5."]', '23514', 'a digit in a sentence (invariant 10)'), ('ready', '[]', '23514', 'no sentence'), ('ready', '["a","b","c","d"]', '23514', 'four sentences')) v(s, j, c, n);
select is(private.report_facts(tests.id('biz_a'), '2026-02-01', '2026-02-28') -> 'comment', 'null'::jsonb, 'an unfinished comment is not in the facts');
select is(private.report_comment_finish(tests.id('biz_a'), '2026-02-01', 'ready', '["You earned {profit}."]'), true, 'submitted → ready');
select is(private.report_comment_finish(tests.id('biz_a'), '2026-02-01', 'failed', null), false, 'ready is final');
select is(private.report_facts(tests.id('biz_a'), '2026-02-01', '2026-02-28') -> 'comment', jsonb_build_object('facts_hash', :h1, 'sentences', '["You earned {profit}."]'::jsonb), 'a ready comment is');
select is(private.report_facts(tests.id('biz_b'), '2026-02-01', '2026-02-28') -> 'comment', 'null'::jsonb, 'and only in its own shop''s');
select private.report_comment_begin(tests.id('biz_a'), '2026-01-01', :h1, 'p@1');
select is(private.report_comment_finish(tests.id('biz_a'), '2026-01-01', 'failed', null), true, 'submitting → failed: the batch could not be created');
select throws_ok(format($$ select private.report_comment_begin(%L, '2026-01-02', repeat('a', 64), 'p') $$, tests.id('biz_a')), '23514', null, 'a month starts on its 1st');

-- ================================================================ who may ask on WhatsApp (SEC-26)
insert into private.wa_contacts (wa_user_id) values ('UG.ao'), ('UG.as'), ('UG.aa'), ('UG.new');
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values
  ('UG.ao', 'active', tests.id('biz_a'), tests.id('a_owner')), ('UG.as', 'active', tests.id('biz_a'), tests.id('a_staff')), ('UG.aa', 'active', tests.id('biz_a'), tests.id('a_accountant'));
create function pg_temp.asks(p_user text) returns jsonb language plpgsql as $$
declare v_id uuid;
begin
  insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
  values ('wamid.b25.' || gen_random_uuid(), p_user, '1', 'text', now(), '{}') returning id into v_id;
  return private.report_sender(p_user, v_id);
end; $$;
select is(pg_temp.asks('UG.ao'), jsonb_build_object('result', 'ok', 'business_id', tests.id('biz_a')), 'the owner: their own shop');
select is(pg_temp.asks(u), '{"result": "not_owner"}'::jsonb, u || ': refused') from (values ('UG.as'), ('UG.aa'), ('UG.new')) v(u);
select throws_ok($$ select private.report_sender('UG.ao', gen_random_uuid()) $$, '22023', null, 'a made-up message: refused');

-- ================================================================ report_facts
create function pg_temp.f(p_t text default 'a', p_start date default '2026-03-01', p_end date default '2026-03-31') returns jsonb language sql as $$
  select private.report_facts(tests.id('biz_' || p_t), p_start, p_end); $$;
create function pg_temp.w(p_name text, p_start date default '2026-03-01', p_end date default '2026-03-31') returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.f('a', p_start, p_end) -> 'wallets') x where x ->> 'id' = tests.id(p_name)::text; $$;
select throws_ok(format('select pg_temp.f(%L, %L, %L)', 'a', s, e), '22023', null, 'facts of ' || s || ' to ' || e || ': refused')
  from (values ('2026-03-02', '2026-03-31'), ('2026-03-01', '2026-04-02'), ('2026-03-01', '2026-02-01')) v(s, e);
select is(private.report_facts(gen_random_uuid(), '2026-03-01', '2026-03-31'), null, 'an unknown shop has no facts');
select tests.id('biz_a') as biz_a \gset
set local role kitabo_definer; -- period_facts' only caller
select private.period_facts(:'biz_a', '2026-03-01', '2026-03-31') as mar, private.period_facts(:'biz_a', '2026-02-01', '2026-02-28') as feb \gset
reset role;
select is(pg_temp.f() ->> 'shop', 'Shop A', 'the shop''s name');
select is(pg_temp.f() -> 'period',   :'mar'::jsonb, 'the month: exactly what B31''s answers read');
select is(pg_temp.f() -> 'before', :'feb'::jsonb, 'and the whole month before it');
select is(pg_temp.f() ->> 'earliest', '2026-03-03', 'the first confirmed day');
select is(pg_temp.f() -> 'categories' ->> 'mm_charges', 'Mobile money charges', 'category names, by code');
select is((select jsonb_agg(x ->> 'id') from jsonb_array_elements(pg_temp.f() -> 'wallets') x), jsonb_build_array(tests.id('a_mtn'), tests.id('a_cash')), 'the shop''s own wallets, cash last');
select is(pg_temp.w('a_mtn') -> 'sums', '[{"kind": "sale", "total": "25000", "waiting": false, "direction": "in"},
  {"kind": "fee", "total": "3500", "waiting": true, "direction": "out"}, {"kind": "transfer", "total": "200000", "waiting": false, "direction": "out"}]'::jsonb,
  'MTN: sums per kind, direction and state, as text (invariants 3, 5)');
select is(pg_temp.w('a_cash') -> 'sums', '[{"kind": "transfer", "total": "200000", "waiting": false, "direction": "in"}]'::jsonb, 'cash: the other leg');
select is(pg_temp.w('a_mtn') -> 'start', 'null'::jsonb, 'no starting balance yet');
select is(pg_temp.w('a_mtn') -> 'agrees', 'true'::jsonb, 'and so nothing to disagree with');

-- A starting balance in February, a sale before the month, one after it, and a rejected row.
update public.accounts set opening_balance_minor = 500000, opening_balance_date = '2026-02-10' where id = tests.id('a_mtn');
select tests.new_txn('a', 'sale', 'in', 7, 'confirmed', 9000::smallint, p_occurred_at => '2026-02-09 12:00+03');     -- before the starting date
select tests.new_txn('a', 'sale', 'in', 10000, 'confirmed', 9000::smallint, p_occurred_at => '2026-02-28 23:59+03');
select tests.new_txn('a', 'sale', 'in', 9, 'confirmed', 9000::smallint, p_occurred_at => '2026-04-01 00:00+03');
select tests.new_txn('a', 'sale', 'in', 11, 'needs_review', p_occurred_at => '2026-03-04 12:00+03') as no_sale \gset
update public.transactions set status = 'rejected' where id = :'no_sale';
select is(pg_temp.w('a_mtn') -> 'start', '{"date": "2026-02-10", "balance": "500000", "before": "10000", "inside": "-178500"}'::jsonb,
  'from the starting date: what moved before the month, and inside it with waiting rows; not a rejected row, nor the days outside');
select is(pg_temp.w('a_mtn', '2026-02-01', '2026-02-28') -> 'start', '{"date": "2026-02-10", "balance": "500000", "before": "0", "inside": "10000"}'::jsonb,
  'a start inside the month: only the rows from that day on');
select is(pg_temp.f() ->> 'earliest', '2026-02-09', 'the first confirmed day moves back');

-- ---- does the balance agree with the statement? (D10) 510,000 on 1 March, +25,000 at 09:00, then two lines at 10:00
select is(pg_temp.w('a_mtn') -> 'agrees', 'true'::jsonb, 'no printed balance: nothing to disagree with');
update public.transactions set balance_after_minor = 535000 where id = tests.id('a_sale');
update public.transactions set balance_after_minor = 531500 where id = tests.id('a_fee');
update public.transactions set balance_after_minor = 331500 where id = tests.id('a_tr_out');
select is(pg_temp.w('a_mtn') -> 'agrees', 'true'::jsonb, 'the last printed balance matches, though two lines share a minute');
select tests.new_txn('a', 'expense', 'out', 500, 'needs_review', p_occurred_at => '2026-03-03 15:00+03') as later \gset
select is(pg_temp.w('a_mtn') -> 'agrees', 'true'::jsonb, 'a payment after the statement''s last line does not matter');
select tests.new_txn('a', 'sale', 'in', 100, 'needs_review', p_occurred_at => '2026-03-02 15:00+03') as extra \gset
select is(pg_temp.w('a_mtn') -> 'agrees', 'false'::jsonb, 'a payment the statement does not explain: it disagrees');
select is(pg_temp.w('a_mtn', '2026-02-01', '2026-02-28') -> 'agrees', 'true'::jsonb, 'February, before the printed line, is not affected');
update public.transactions set status = 'rejected' where id = :'extra';
select is(pg_temp.w('a_mtn') -> 'agrees', 'true'::jsonb, 'once it is rejected, they agree again');
-- A forwarded SMS has no exact time: stored at noon, though the money moved at 08:00 that day.
update public.transactions set balance_after_minor = 331600 where id = tests.id('a_tr_out');
update public.transactions set status = 'rejected' where id = :'later';
insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, confidence_bp, status, extractor_version, prompt_version, confidence_signals)
values (tests.id('biz_a'), tests.id('a_mtn'), 'sale', 'in', 100, 'UGX', '2026-03-03 12:00+03', 9000, 'confirmed', 'sms_regex@1', 'none', '{"dedupe": {"time_trusted": false}}') returning id as sms \gset
insert into public.transaction_sources (business_id, transaction_id, source_id, locator) values (tests.id('biz_a'), :'sms', tests.id('a_src'), '{"page": 1, "line": 9}');
select is(pg_temp.w('a_mtn') -> 'agrees', 'true'::jsonb, 'an SMS at noon is compared at the end of its day');

-- ---- sales by their best proof: 25,100 so far in March, all on a statement nobody has checked yet
select is(pg_temp.f() -> 'proof', '{"receipts": "0", "messages": "25100", "statements": "0"}'::jsonb, 'a statement that did not balance is not counted as one that did');
update public.transactions set confidence_signals = '{"signals": ["balance_reconciled"]}' where id = tests.id('a_sale');
select is(pg_temp.f() -> 'proof', '{"receipts": "0", "messages": "0", "statements": "25100"}'::jsonb, 'one of its rows says it balances: so does the whole statement, and rows it was only attached to');
create function pg_temp.src(p_kind public.source_kind) returns uuid language sql as $$
  insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
  values (tests.id('biz_a'), p_kind, tests.id('biz_a') || '/' || gen_random_uuid(), encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'application/pdf', 1, 'whatsapp') returning id; $$;
create function pg_temp.sale(p_amount bigint, p_source uuid, p_dir public.txn_direction default 'in') returns uuid language plpgsql as $$
declare v_id uuid := tests.new_txn('a', 'sale', p_dir, p_amount, 'confirmed', 9000::smallint, p_counterparty => tests.id('a_cp'), p_occurred_at => '2026-03-10 12:00+03', p_with_source => false);
begin
  insert into public.transaction_sources (business_id, transaction_id, source_id, locator, created_at) values (tests.id('biz_a'), v_id, p_source, '{"page": 1, "line": 1}', now() - interval '1 hour');
  return v_id;
end; $$;
select pg_temp.sale(3000, pg_temp.src('receipt_image')) as rec, pg_temp.sale(400, pg_temp.src('voice_note')), pg_temp.sale(50, pg_temp.src('text_message'), 'out'), pg_temp.src('airtel_statement') as bad \gset
select is(pg_temp.f() -> 'proof', '{"receipts": "3000", "messages": "350", "statements": "25100"}'::jsonb, 'receipts and messages apart, refunds taken off');
insert into public.transaction_sources (business_id, transaction_id, source_id, locator) values (tests.id('biz_a'), :'rec', :'bad', '{"page": 1, "line": 1}');
select is(pg_temp.f() -> 'proof' ->> 'receipts', '3000', 'an unbalanced statement attached later adds nothing');
insert into public.transaction_sources (business_id, transaction_id, source_id, locator) values (tests.id('biz_a'), :'rec', tests.id('a_src'), '{"page": 3, "line": 1}');
select is(pg_temp.f() -> 'proof' ->> 'statements', '28100', 'a balanced one does');
select is((select sum(value::bigint)::text from jsonb_each_text(pg_temp.f() -> 'proof')),
  (select sum(case s ->> 'direction' when 'in' then (s ->> 'total')::bigint else -(s ->> 'total')::bigint end)::text from jsonb_array_elements(pg_temp.f() -> 'period' -> 'sums') s where s ->> 'kind' = 'sale'),
  'the three always add up to the sales');
select is(pg_temp.f('b') -> 'proof', '{"receipts": "0", "messages": "25000", "statements": "0"}'::jsonb, 'shop B: only its own sale (invariant 1)');

-- ---- an archived wallet shows only in a month where it moved
update public.accounts set archived_at = now() where id = tests.id('a_cash');
select is(jsonb_array_length(pg_temp.f() -> 'wallets'), 2, 'archived, with money moved in March: shown');
select is(jsonb_array_length(pg_temp.f('a', '2026-05-01', '2026-05-31') -> 'wallets'), 1, 'and gone from a month where nothing moved');

-- ================================================================ a statement's starting balance (domain.md §3, D9)
create function pg_temp.open_with(p_t text, p_account text, p_balance jsonb, p_date text) returns jsonb language plpgsql as $$
declare v_id uuid; v_out jsonb;
begin
  insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
  values (tests.id('biz_' || p_t), 'airtel_statement', tests.id('biz_' || p_t) || '/' || gen_random_uuid() || '.pdf', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'application/pdf', 1, 'whatsapp') returning id into v_id;
  update public.sources set status = 'stored' where id = v_id;
  update public.sources set status = 'extracting' where id = v_id;
  perform tests.authenticate_service();
  v_out := public.books_write_batch(tests.id('biz_' || p_t), v_id, jsonb_build_array(jsonb_build_object('op', 'opening', 'account_id', tests.id(p_account), 'balance_minor', p_balance, 'date', p_date)), '2027-01-16');
  reset role;
  return v_out;
end; $$;
create function pg_temp.ob(p_account text) returns text language sql as $$
  select coalesce(opening_balance_date::text, 'none') || ' ' || opening_balance_minor from public.accounts where id = tests.id(p_account); $$;
select is(pg_temp.ob('b_mtn'), 'none 0', 'a wallet starts with no starting balance');
select is(pg_temp.open_with('b', 'b_mtn', '"9007199254740993"', '2026-03-10') ->> 'inserted', '0', 'the op writes no transaction');
select is(pg_temp.ob('b_mtn'), '2026-03-10 9007199254740993', 'the first reconciled statement sets it, exact above 2^53');
select pg_temp.open_with('b', 'b_mtn', '"5"', '2026-03-10');
select is(pg_temp.ob('b_mtn'), '2026-03-10 9007199254740993', 'the same date: nothing changes (invariant 8)');
select pg_temp.open_with('b', 'b_mtn', '"6"', '2026-04-01');
select is(pg_temp.ob('b_mtn'), '2026-03-10 9007199254740993', 'a later statement: nothing changes');
select pg_temp.open_with('b', 'b_mtn', '"-700"', '2026-02-01');
select is(pg_temp.ob('b_mtn'), '2026-02-01 -700', 'an older statement moves it back');
select throws_ok(format('select pg_temp.open_with(%L, %L, %L::jsonb, %L)', t, a, b, d), '22023', null, n)
  from (values ('b', 'b_cash', '"5"', '2026-01-01', 'cash never gets one'), ('b', 'a_mtn', '"5"', '2026-01-01', 'another shop''s wallet: refused (invariant 1)'),
               ('b', 'b_mtn', '5', '2026-01-01', 'money as a number: refused (invariant 3)'), ('b', 'b_mtn', '"5"', null, 'no date: refused')) v(t, a, b, d, n);

set constraints all immediate;
set constraints all deferred;
select * from finish();
rollback;
