-- Q110 · a resent statement gives its wallet a starting balance from the lines it left in the books (domain.md §3;
-- SEC-26; invariants 1, 3, 7, 8). Shop B's wallet is used; tests.seed_books() left it without a start.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(33);

-- ================================================================ fence
select ok((select bool_and(not p.prosecdef and coalesce('search_path=""' = any (p.proconfig), false)
                           and has_function_privilege('service_role', p.oid, 'execute')
                           and not has_function_privilege('anon', p.oid, 'execute')
                           and not has_function_privilege('authenticated', p.oid, 'execute')) and count(*) = 2
             from pg_proc p where p.proname = 'statement_start_set'), 'the function and its wrapper: invoker, empty search_path, service_role only');

-- ================================================================ helpers
create function pg_temp.src(p_t text default 'b', p_kind public.source_kind default 'momo_statement', p_status text default 'extracted') returns uuid language plpgsql as $$
declare v_id uuid; v_s text;
begin
  insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
  values (tests.id('biz_' || p_t), p_kind, tests.id('biz_' || p_t) || '/' || gen_random_uuid() || '.pdf', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'application/pdf', 1, 'whatsapp') returning id into v_id;
  foreach v_s in array array['stored', 'extracting', 'extracted', 'purged'] loop
    update public.sources set status = v_s::public.source_status where id = v_id;
    exit when v_s = p_status;
  end loop;
  return v_id;
end; $$;
-- One stored line: +in / −out, its printed balance, its day, its place on page 1.
create function pg_temp.line(p_src uuid, p_line int, p_signed bigint, p_balance bigint, p_day text, p_sig jsonb default '{"signals": ["balance_reconciled"], "hard_rules": []}',
                             p_leg public.txn_ref_leg default 'main', p_account text default 'mtn', p_ref text default null) returns uuid language plpgsql as $$
declare v_id uuid; v_biz uuid; v_t text;
begin
  select s.business_id into v_biz from public.sources s where s.id = p_src;
  v_t := case when v_biz = tests.id('biz_a') then 'a' else 'b' end;
  insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, balance_after_minor, ref_leg, external_ref,
                                   confidence_bp, confidence_signals, status, extractor_version, prompt_version)
  values (v_biz, tests.id(v_t || '_' || p_account), case when p_signed > 0 then 'sale' else 'expense' end::public.txn_kind, case when p_signed > 0 then 'in' else 'out' end::public.txn_direction,
          abs(p_signed), 'UGX', (p_day || ' 09:00+03')::timestamptz, p_balance, p_leg, p_ref, 5000, p_sig, 'needs_review', 'test@1', 'none') returning id into v_id;
  insert into public.transaction_sources (business_id, transaction_id, source_id, locator) values (v_biz, v_id, p_src, jsonb_build_object('page', 1, 'line', p_line));
  return v_id;
end; $$;
create function pg_temp.run(p_src uuid, p_t text default 'b') returns jsonb language plpgsql as $$
declare v_out jsonb;
begin
  perform tests.authenticate_service();
  v_out := public.statement_start_set(tests.id('biz_' || p_t), p_src);
  reset role;
  return v_out;
end; $$;
create function pg_temp.ob(p_account text default 'b_mtn') returns text language sql as $$
  select coalesce(opening_balance_date::text, 'none') || ' ' || opening_balance_minor from public.accounts where id = tests.id(p_account); $$;
create function pg_temp.clear() returns void language sql as $$
  update public.accounts set opening_balance_date = null, opening_balance_minor = 0 where id = tests.id('b_mtn'); $$;
\set none '\'{"result": null}\'::jsonb'
\set unusable '\'{"result": "unusable"}\'::jsonb'

-- ================================================================ the start
select pg_temp.src() as s1 \gset
select pg_temp.line(:'s1', 1, -300, 700, '2026-06-02'), pg_temp.line(:'s1', 2, 9007199254740993, 9007199254741593, '2026-06-05'),
       pg_temp.line(:'s1', 2, -100, null, '2026-06-05', '{"signals": ["balance_reconciled"]}', 'fee'), pg_temp.line(:'s1', 10, -593, 9007199254741000, '2026-06-06');
select count(*) as txns from public.transactions \gset
select is(pg_temp.run(:'s1', 'a'), :none, 'asked for another shop: nothing (invariant 1)');
select is(pg_temp.ob(), 'none 0', 'and nothing set');
select is(pg_temp.run(:'s1'), '{"result": "set", "provider": "mtn_momo", "date": "2026-06-02"}'::jsonb, 'set: the wallet and the first line''s day, no amount');
select is(pg_temp.ob(), '2026-06-02 1000', 'the balance before the first line; a fee counts with its line, exact above 2^53');
select is(pg_temp.ob('a_mtn'), 'none 0', 'the other shop''s wallet is untouched');
select is(pg_temp.run(:'s1') ->> 'result', 'set', 'a rerun gives the same answer (invariant 8)');
select is((select count(*) from public.transactions), :txns::bigint, 'no transaction was added');

-- ---- the earliest start wins
select pg_temp.src(p_status => 'purged') as s2 \gset
select pg_temp.line(:'s2', 1, 50, -650, '2026-05-01');
select is(pg_temp.run(:'s2') ->> 'date', '2026-05-01', 'an older statement, its raw file already deleted: moves it back');
select is(pg_temp.ob(), '2026-05-01 -700', 'to its own balance, which may be negative');
select is(pg_temp.run(:'s1'), :none, 'the later one again: nothing to say');
select is(pg_temp.ob(), '2026-05-01 -700', 'and nothing changes');

-- ---- a line first read from another source (an SMS) still counts
select pg_temp.clear();
select pg_temp.src(p_kind => 'sms_forward') as sms \gset
select pg_temp.src() as s3 \gset
select pg_temp.line(:'sms', 1, 40, 140, '2026-06-01', '{"signals": [], "hard_rules": ["extractor:date_unparsed"]}') as smsrow \gset
update public.transaction_sources set created_at = now() - interval '1 day' where transaction_id = :'smsrow';
insert into public.transaction_sources (business_id, transaction_id, source_id, locator) values (tests.id('biz_b'), :'smsrow', :'s3', '{"page": 1, "line": 1}');
select is(pg_temp.run(:'s3'), :unusable, 'no line first read from it: nothing says it balanced');
select pg_temp.line(:'s3', 2, 10, 150, '2026-06-02');
select is(pg_temp.run(:'s3') ->> 'result', 'set', 'with one that says so: set, and the SMS''s own marks don''t block it');
select is(pg_temp.ob(), '2026-06-01 100', 'from the first line, whoever read it first');

-- ================================================================ refused
create function pg_temp.refuse(p_name text, p_sig jsonb, p_day2 text default '2026-06-03', p_balance2 bigint default 120) returns text language plpgsql as $$
declare v_s uuid := pg_temp.src(); v_out jsonb;
begin
  perform pg_temp.clear();
  perform pg_temp.line(v_s, 1, 10, 110, '2026-06-02'), pg_temp.line(v_s, 2, 10, p_balance2, p_day2, p_sig);
  v_out := pg_temp.run(v_s);
  return is(v_out::text || ' ' || pg_temp.ob(), '{"result": "unusable"} none 0', p_name);
end; $$;
select pg_temp.refuse('a mark: ' || r, jsonb_build_object('signals', '["balance_reconciled"]'::jsonb, 'hard_rules', jsonb_build_array(r)))
  from (values ('reconciliation_failed'), ('extractor:account_ambiguous'), ('extractor:date_unparsed'), ('date_out_of_bounds')) v(r);
select pg_temp.refuse('a printed balance that leads elsewhere', '{"signals": ["balance_reconciled"]}', p_balance2 => 121);
select pg_temp.refuse('a line dated before the first', '{"signals": ["balance_reconciled"]}', '2026-06-01');

select pg_temp.clear();
select pg_temp.src() as s4 \gset
select pg_temp.line(:'s4', 1, 10, 110, '2026-06-02', '{"signals": [], "hard_rules": []}');
select is(pg_temp.run(:'s4'), :unusable, 'a statement not marked as balanced (invariant 7)');
select is(pg_temp.ob(), 'none 0', 'sets nothing');
update public.accounts set opening_balance_date = '2026-08-01', opening_balance_minor = 5 where id = tests.id('b_mtn');
select is(pg_temp.run(:'s4'), :none, 'the wallet has a start from elsewhere: nothing to say');
select is(pg_temp.ob(), '2026-08-01 5', 'and it stays');

-- ---- two wallets, cash, other sources, states that aren't read yet
select pg_temp.clear();
insert into public.accounts (business_id, kind, provider, display_name) values (tests.id('biz_b'), 'mobile_money', 'airtel_money', 'Airtel') returning id as air \gset
insert into _t values ('b_air', :'air');
select pg_temp.src() as s5 \gset
select pg_temp.line(:'s5', 1, 10, 110, '2026-06-02'), pg_temp.line(:'s5', 2, 10, 120, '2026-06-03', p_account => 'air');
select is(pg_temp.run(:'s5'), :unusable, 'lines in two wallets: refused');
select pg_temp.src() as s6 \gset
select pg_temp.line(:'s6', 1, 10, 110, '2026-06-02', p_account => 'cash');
select is(pg_temp.run(:'s6'), :none, 'lines in cash only: cash never gets a start');
select is(pg_temp.ob('b_cash'), 'none 0', 'and has none');
select is(pg_temp.run(pg_temp.src()), :none, 'a source with no payments');
select is(pg_temp.run(:'sms'), :none, 'not a statement');
select pg_temp.src(p_status => 'extracting') as s7 \gset
select pg_temp.line(:'s7', 1, 10, 110, '2026-06-02');
select is(pg_temp.run(:'s7'), :none, 'still being read: that read sets the start itself');
select is(pg_temp.ob(), 'none 0', 'nothing set');
select throws_ok($$select private.statement_start_set(null, gen_random_uuid())$$, '22004', null, 'a missing argument');

set constraints all immediate;
set constraints all deferred;
select * from finish();
rollback;
