-- B31 · period_facts and owner_facts: who may ask, for which shop, and what counts (SEC-20, SEC-26; invariants 1, 3, 5).
-- tests.seed_books() puts these on 3 March 2026 in each shop: a confirmed sale of 25,000, a fee of 3,500 that
-- waits, and a confirmed transfer pair of 200,000.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(40);

-- ================================================================ fixtures
insert into private.wa_contacts (wa_user_id) values ('UG.ao'), ('UG.as'), ('UG.aa'), ('UG.bo'), ('UG.new');
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values
  ('UG.ao', 'active',       tests.id('biz_a'), tests.id('a_owner')),
  ('UG.as', 'active',       tests.id('biz_a'), tests.id('a_staff')),
  ('UG.aa', 'active',       tests.id('biz_a'), tests.id('a_accountant')),
  ('UG.bo', 'first_upload', tests.id('biz_b'), tests.id('b_owner'));
create function pg_temp.inb(p_user text) returns uuid language sql as $$
  insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
  values ('wamid.b31.' || gen_random_uuid(), p_user, '1', 'text', now(), '{}') returning id;
$$;
create function pg_temp.asks(p_user text, p_start date default '2026-03-02', p_end date default '2026-03-08') returns jsonb language plpgsql as $$
declare
  v_id uuid := pg_temp.inb(p_user); -- its own statement: owner_facts is STABLE and can't see a row made by its caller's
begin
  return private.owner_facts(p_user, v_id, p_start, p_end);
end;
$$;
create function pg_temp.total(p jsonb, p_kind text, p_dir text, p_cat text) returns text language sql as $$
  select s ->> 'total' from jsonb_array_elements(p -> 'sums') s where s ->> 'kind' = p_kind and s ->> 'direction' = p_dir and s ->> 'category' = p_cat;
$$;

-- ================================================================ fence
create temp table _fns (name text) on commit drop;
insert into _fns values ('period_facts'), ('owner_facts');
select is((select count(*)::int from pg_proc p join _fns f on f.name = p.proname where p.pronamespace = 'private'::regnamespace), 2, 'the 2 private functions exist once each');
select ok((select bool_and(p.proowner = 'kitabo_definer'::regrole and p.prosecdef and coalesce('search_path=""' = any (p.proconfig), false))
             from pg_proc p join _fns f on f.name = p.proname where p.pronamespace = 'private'::regnamespace),
  'owned by kitabo_definer, SECURITY DEFINER, empty search_path');
select ok(not exists (select 1 from pg_proc p join _fns f on f.name = p.proname, (values ('anon'), ('authenticated')) r(role)
                       where has_function_privilege(r.role, p.oid, 'execute')), 'anon and authenticated cannot execute them, nor the wrapper');
select is((select array_agg(p.proname::text) from pg_proc p join _fns f on f.name = p.proname
            where p.pronamespace = 'public'::regnamespace and not p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')),
  array['owner_facts'], 'service_role has one invoker wrapper: owner_facts');
select ok(not has_function_privilege('service_role', 'private.period_facts(uuid,date,date)', 'execute'), 'service_role cannot read a shop by its id');
select tests.authenticate_service();
select throws_ok($$ select public.owner_facts('UG.ao', gen_random_uuid(), '2026-03-02', '2026-03-08') $$, '22023', null, 'the wrapper runs as service_role, and refuses a made-up message');
reset role;

select pg_temp.inb('UG.ao') as in_ao, pg_temp.inb('UG.as') as in_as, pg_temp.inb('UG.bo') as in_bo \gset
-- ================================================================ who may ask (domain.md §2, SEC-26)
select is(pg_temp.asks('UG.ao') ->> 'result', 'ok', 'the owner gets an answer');
select is(pg_temp.asks('UG.bo') ->> 'result', 'ok', 'an owner still in first_upload too');
select is(pg_temp.asks('UG.as'), '{"result": "not_owner"}'::jsonb, 'staff: refused, and no figure comes back');
select is(pg_temp.asks('UG.aa'), '{"result": "not_owner"}'::jsonb, 'accountant: refused, no figure (D1)');
select is(pg_temp.asks('UG.new'), '{"result": "not_owner"}'::jsonb, 'a number that never connected: no figure');
select is(private.owner_facts('UG.ao', :'in_ao', '2026-03-02', '2026-03-08') ->> 'result', 'ok', 'their own message: answered');
select throws_ok(format('select private.owner_facts(%L, %L, %L, %L)', 'UG.ao', :'in_bo', '2026-03-02', '2026-03-08'), '22023', 'owner_facts: the sender''s own message is required', 'another shop''s message: refused');
select throws_ok(format('select private.owner_facts(%L, %L, %L, %L)', 'UG.ao', :'in_as', '2026-03-02', '2026-03-08'), '22023', 'owner_facts: the sender''s own message is required', 'a staff member''s message under the owner''s number: refused');
select throws_ok($$ select private.owner_facts('UG.ao', null, '2026-03-02', '2026-03-08') $$, '22023', null, 'no message: refused');
update private.wa_onboarding set state = 'new_number', business_id = null, profile_id = null where wa_user_id = 'UG.ao';
select is(pg_temp.asks('UG.ao'), '{"result": "not_owner"}'::jsonb, 'a disconnected owner: no figure');
update private.wa_onboarding set state = 'active', business_id = tests.id('biz_a'), profile_id = tests.id('a_owner') where wa_user_id = 'UG.ao';

-- ================================================================ the period
select throws_ok($$ select pg_temp.asks('UG.ao', '2026-03-08', '2026-03-07') $$, '22023', 'owner_facts: a period of 1 to 366 days is required', 'an end before its start');
select throws_ok($$ select pg_temp.asks('UG.ao', '2026-01-01', '2027-01-02') $$, '22023', 'owner_facts: a period of 1 to 366 days is required', '367 days');
select throws_ok($$ select pg_temp.asks('UG.ao', null, '2026-03-08') $$, '22023', 'owner_facts: a period of 1 to 366 days is required', 'no start');
select is(pg_temp.asks('UG.ao', '2026-01-01', '2027-01-01') ->> 'result', 'ok', '366 days');

-- ================================================================ what counts (domain.md §10)
select is(pg_temp.asks('UG.ao') ->> 'currency', 'UGX', 'the shop''s currency');
select is(pg_temp.total(pg_temp.asks('UG.ao'), 'sale', 'in', 'sales'), '25000', 'the confirmed sale, under its category');
select is(pg_temp.total(pg_temp.asks('UG.ao'), 'fee', 'out', 'mm_charges'), null, 'the waiting fee is not in the sums (invariant 5)');
select is(pg_temp.asks('UG.ao') -> 'waiting', '1'::jsonb, 'it is counted as waiting');
select is(pg_temp.asks('UG.ao') ->> 'waiting_total', '3500', 'with its amount, as text');

select tests.new_txn('a', 'sale', 'in', 9007199254740993, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-02 00:00+03'); -- the first minute; above 2^53
select tests.new_txn('a', 'sale', 'in', 5, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-08 23:59+03');  -- the last minute
select tests.new_txn('a', 'sale', 'in', 70000, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-01 23:59+03');  -- the day before
select tests.new_txn('a', 'sale', 'in', 70000, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-09 00:00+03');  -- the day after
select tests.new_txn('a', 'sale', 'in', 80000, 'needs_review', p_occurred_at => '2026-03-04 10:00+03') as no_sale \gset
update public.transactions set status = 'rejected' where id = :'no_sale';
select tests.new_txn('a', 'expense', 'out', 900, 'needs_review', p_occurred_at => '2026-03-09 00:00+03');
select is((select sum((s ->> 'total')::numeric)::text from jsonb_array_elements(pg_temp.asks('UG.ao') -> 'sums') s where s ->> 'kind' = 'sale'),
  '9007199254765998', 'both edge days count, the days around them and a rejected row do not; exact above 2^53');
select ok((select bool_and(jsonb_typeof(s -> 'total') = 'string') from jsonb_array_elements(pg_temp.asks('UG.ao') -> 'sums') s), 'every sum is text (invariant 3)');
select is(pg_temp.asks('UG.ao') -> 'waiting', '1'::jsonb, 'a payment waiting on the next day is not in this period');
select is(pg_temp.asks('UG.ao') ->> 'latest', '2026-03-09', 'latest is the newest confirmed day, also outside the period');

-- A transfer pair that waits: two rows, one payment.
select gen_random_uuid() as g \gset
insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, transfer_group_id, confidence_bp, status, extractor_version, prompt_version)
values (tests.id('biz_a'), tests.id('a_mtn'),  'transfer', 'out', 60000, 'UGX', '2026-03-05 10:00+03', :'g', 6000, 'needs_review', 't@1', 'none'),
       (tests.id('biz_a'), tests.id('a_cash'), 'transfer', 'in',  60000, 'UGX', '2026-03-05 10:00+03', :'g', 6000, 'needs_review', 't@1', 'none');
select is(pg_temp.asks('UG.ao') -> 'waiting', '2'::jsonb, 'both legs of a transfer count once');
select is(pg_temp.asks('UG.ao') ->> 'waiting_total', '63500', 'and so does its amount');

-- A cost with no category, and one with.
insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, category_id, confidence_bp, status, extractor_version, prompt_version)
values (tests.id('biz_a'), tests.id('a_cash'), 'expense',        'out', 700,  'UGX', '2026-03-05 10:00+03', null,                    9000, 'confirmed', 't@1', 'none'),
       (tests.id('biz_a'), tests.id('a_cash'), 'stock_purchase', 'out', 4000, 'UGX', '2026-03-05 10:00+03', tests.id('a_cat_stock'), 9000, 'confirmed', 't@1', 'none'),
       (tests.id('biz_a'), tests.id('a_cash'), 'stock_purchase', 'in',  1000, 'UGX', '2026-03-05 11:00+03', tests.id('a_cat_stock'), 9000, 'confirmed', 't@1', 'none');
select is(pg_temp.total(pg_temp.asks('UG.ao'), 'expense', 'out', 'uncategorised'), '700', 'no category reads as uncategorised');
select is(pg_temp.total(pg_temp.asks('UG.ao'), 'stock_purchase', 'out', 'stock'), '4000', 'stock bought');
select is(pg_temp.total(pg_temp.asks('UG.ao'), 'stock_purchase', 'in', 'stock'), '1000', 'and a supplier''s refund, apart by direction');

-- ================================================================ the other shop (invariant 1)
select is(pg_temp.total(pg_temp.asks('UG.bo'), 'sale', 'in', 'sales'), '25000', 'B hears only its own sale');
select is(pg_temp.asks('UG.bo') ->> 'latest', '2026-03-03', 'and its own latest day');
select is(pg_temp.asks('UG.bo') -> 'waiting', '1'::jsonb, 'and its own waiting item');

-- ================================================================ an empty period and an empty shop
select is(pg_temp.asks('UG.bo', '2026-04-01', '2026-04-30') - 'latest',
  '{"result": "ok", "currency": "UGX", "sums": [], "waiting": 0, "waiting_total": "0"}'::jsonb, 'an empty period: no sums, nothing waiting');
delete from public.transaction_sources where business_id = tests.id('biz_b');
delete from public.transactions where business_id = tests.id('biz_b');
select is(pg_temp.asks('UG.bo') -> 'latest', 'null'::jsonb, 'a shop with no records has no latest day');
set local role kitabo_definer; -- its only caller
select private.period_facts(gen_random_uuid(), '2026-03-02', '2026-03-08') is null as unknown_shop \gset
reset role;
select ok(:'unknown_shop'::boolean, 'an unknown shop has no facts');

select * from finish();
rollback;
