-- B20 · media pipeline: source links, password question, summary batching, books writer
-- (plans/B20-media-pipeline.md D2, D5, D6, D7, D10, D13; flows §8, §10; SEC-26; invariants 1, 3, 5, 6, 8, 9).
-- Deferred proof and pair checks are forced with `set constraints all immediate`, then set back.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(50);

-- ---------------------------------------------------------------- fence
select ok((select relrowsecurity from pg_class where oid = 'private.wa_source_links'::regclass), 'RLS is on for wa_source_links');
select ok((select relrowsecurity from pg_class where oid = 'private.wa_pending_password'::regclass), 'RLS is on for wa_pending_password');
select is((select count(*)::int from pg_policy
            where polrelid in ('private.wa_source_links'::regclass, 'private.wa_pending_password'::regclass)), 0,
  'neither table has a policy (deny-all)');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('private.wa_source_links'), ('private.wa_pending_password')) t(tbl),
                (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
   where has_table_privilege(r.role, t.tbl, p.priv)
), 'anon, authenticated and service_role have no privilege on either table');
select set_eq(
  $$ select attname::text from pg_attribute where attrelid = 'private.wa_pending_password'::regclass and attnum > 0 and not attisdropped $$,
  array['wa_user_id', 'business_id', 'source_id', 'attempts', 'asked_at'],
  'wa_pending_password holds ids, a counter and a time: no column can hold a password (D2)');

-- Every new wrapper: service_role only.
create temp table _fns (sig text) on commit drop;
insert into _fns values
  ('public.source_create(uuid, uuid, text, public.source_kind, text, bigint, text, text)'),
  ('public.source_move(uuid, uuid, public.source_status, public.source_status, text)'),
  ('public.books_write_batch(uuid, uuid, jsonb, date)'),
  ('public.wa_source_link(uuid)'),
  ('public.wa_source_finish(uuid, uuid, text, boolean)'),
  ('public.wa_onboarding_activate(text)'),
  ('public.wa_password_ask(uuid, uuid)'),
  ('public.wa_password_get(text)'),
  ('public.wa_password_try(text, uuid)'),
  ('public.wa_password_clear(text, uuid)'),
  ('public.wa_summary_claim(uuid, interval)'),
  ('public.wa_summary_done(uuid)');
select ok(not exists (select 1 from _fns, (values ('anon'), ('authenticated')) r(role)
                       where has_function_privilege(r.role, sig, 'execute')),
  'anon and authenticated cannot execute any B20 wrapper');
select ok(not exists (select 1 from _fns where not has_function_privilege('service_role', sig, 'execute')),
  'service_role can execute every B20 wrapper');
select ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname in ('wa_upload_business', 'wa_link_by_inbound', 'wa_link_insert',
           'wa_source_link', 'wa_source_finish', 'wa_onboarding_activate', 'wa_password_ask', 'wa_password_get',
           'wa_password_try', 'wa_password_clear', 'wa_summary_claim', 'wa_summary_done')
     and (not p.prosecdef or p.proowner <> 'kitabo_definer'::regrole
          or not coalesce('search_path=""' = any (p.proconfig), false))
), 'the private-table helpers are SECURITY DEFINER, owned by kitabo_definer, with an empty search_path');
select ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname in ('source_create', 'source_move', 'books_write_batch') and p.prosecdef
), 'the book writers are SECURITY INVOKER (service_role rights only)');

-- ---------------------------------------------------------------- fixtures (as the test superuser)
-- up1 uploads to A (first_upload), up2 is still choosing wallets in A, upb uploads to B.
insert into private.wa_contacts (wa_user_id) values ('UG.up1'), ('UG.up2'), ('UG.upb');
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id, wallets_pending) values
  ('UG.up1', 'first_upload', tests.id('biz_a'), tests.id('a_owner'), null),
  ('UG.up2', 'wallets',      tests.id('biz_a'), tests.id('a_staff'), null),
  ('UG.upb', 'first_upload', tests.id('biz_b'), tests.id('b_owner'), null);
insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
select 'wamid.' || k, u, '1', 'document', '2026-12-17T08:00:00Z', '{}'
  from (values ('M1', 'UG.up1'), ('M2', 'UG.up1'), ('M3', 'UG.up1'), ('M21', 'UG.up2'), ('MB', 'UG.upb')) v(k, u);
insert into _t select lower(substr(wa_message_id, 7)), id from private.inbound_messages
 where wa_message_id in ('wamid.M1', 'wamid.M2', 'wamid.M3', 'wamid.M21', 'wamid.MB');

-- Paths and hashes as the API builds them: <business_id>/<uuid>.<ext>, sha256 hex.
select tests.id('biz_a')::text || '/' || gen_random_uuid()::text || '.pdf' as path1 \gset
select tests.id('biz_a')::text || '/' || gen_random_uuid()::text || '.pdf' as path3 \gset
select repeat('a', 64) as sha1, repeat('c', 64) as sha3 \gset

-- ---------------------------------------------------------------- source_create (D7, invariant 8, SEC-26)
select tests.authenticate_service();

select public.source_create(tests.id('biz_a'), tests.id('m1'), 'UG.up1', 'airtel_statement',
                            'application/pdf', 1000, :'sha1', :'path1') as c1 \gset
select is((:'c1'::jsonb ->> 'duplicate')::boolean, false, 'a new file becomes a source');
reset role;
insert into _t values ('s1', (:'c1'::jsonb ->> 'source_id')::uuid);
select tests.authenticate_service();
select is((public.source_create(tests.id('biz_a'), tests.id('m1'), 'UG.up1', 'airtel_statement',
                                'application/pdf', 1000, :'sha1', :'path1') ->> 'source_id')::uuid,
          tests.id('s1'), 'the same message again returns the same source (ingest retry)');

select public.source_create(tests.id('biz_a'), tests.id('m2'), 'UG.up1', 'airtel_statement',
                            'application/pdf', 1000, :'sha1', :'path3') as c2 \gset
select ok((:'c2'::jsonb ->> 'duplicate')::boolean and (:'c2'::jsonb ->> 'duplicate_of')::uuid = tests.id('s1'),
  'the same bytes in another message are a duplicate of the first source');
reset role;
insert into _t values ('s_dup', (:'c2'::jsonb ->> 'source_id')::uuid);
select tests.authenticate_service();

select throws_ok(format('select public.source_create(%L, %L, %L, %L, %L, 1, %L, %L)', tests.id('biz_b'), tests.id('m3'),
  'UG.up1', 'airtel_statement', 'application/pdf', repeat('b', 64), :'path3'), '42501', null,
  'SEC-26: a contact cannot upload into another business');
select throws_ok(format('select public.source_create(%L, %L, %L, %L, %L, 1, %L, %L)', tests.id('biz_a'), tests.id('m21'),
  'UG.up2', 'airtel_statement', 'application/pdf', repeat('b', 64), :'path3'), '42501', null,
  'a contact still onboarding (wallets) cannot upload');
select throws_ok(format('select public.source_create(%L, %L, %L, %L, %L, 1, %L, %L)', tests.id('biz_a'), tests.id('mb'),
  'UG.up1', 'airtel_statement', 'application/pdf', repeat('b', 64), :'path3'), '42501', null,
  'SEC-26: a message of another contact cannot be claimed');

-- ---------------------------------------------------------------- source_move (flows §10)
select ok(public.source_move(tests.id('biz_a'), tests.id('s1'), 'received', 'stored', null), 'received → stored');
select ok(not public.source_move(tests.id('biz_a'), tests.id('s1'), 'received', 'stored', null),
  'the same move again changes nothing (compare-and-set)');
select ok(not public.source_move(tests.id('biz_b'), tests.id('s1'), 'stored', 'extracting', null),
  'SEC-26: another business cannot move the source');
select throws_ok(format('select public.source_move(%L, %L, %L, %L, null)', tests.id('biz_a'), tests.id('s1'), 'stored', 'extracted'),
  '23514', null, 'stored → extracted skips a state and is refused by the B04 guard');

-- ---------------------------------------------------------------- books_write_batch (D6)
create temp table _ops (name text primary key, ops jsonb) on commit drop;
insert into _ops values ('good', jsonb_build_array(
  jsonb_build_object('op', 'insert', 'ref', 'r:1', 'locator', '{"page": 1, "line": 1}'::jsonb, 'excerpt', 'Paid 5,000',
    'txn', jsonb_build_object('account_id', tests.id('a_mtn'), 'kind', 'expense', 'direction', 'out',
      'amount_minor', '5000', 'currency', 'UGX', 'occurred_at', '2026-12-10T09:00:00+03:00', 'external_ref', 'B20T1',
      'confidence_bp', 9000, 'confidence_signals', '{"reconciled": true}'::jsonb, 'status', 'confirmed',
      'extractor_version', 'airtel_pdf@1', 'prompt_version', 'none')),
  jsonb_build_object('op', 'insert', 'ref', 'r:2', 'locator', '{"page": 1, "line": 2}'::jsonb,
    'txn', jsonb_build_object('account_id', tests.id('a_mtn'), 'kind', 'transfer', 'direction', 'out',
      'amount_minor', '20000', 'currency', 'UGX', 'occurred_at', '2026-12-10T10:00:00+03:00', 'external_ref', 'B20T2',
      'transfer_group', 'g:1', 'confidence_bp', 9000, 'status', 'confirmed',
      'extractor_version', 'airtel_pdf@1', 'prompt_version', 'none')),
  jsonb_build_object('op', 'insert', 'ref', 'r:2#implied', 'locator', '{"page": 1, "line": 2}'::jsonb,
    'txn', jsonb_build_object('account_id', tests.id('a_cash'), 'kind', 'transfer', 'direction', 'in',
      'amount_minor', '20000', 'currency', 'UGX', 'occurred_at', '2026-12-10T10:00:00+03:00',
      'transfer_group', 'g:1', 'confidence_bp', 7000, 'status', 'needs_review',
      'extractor_version', 'airtel_pdf@1', 'prompt_version', 'none')),
  jsonb_build_object('op', 'attach', 'to', tests.id('a_sale'), 'locator', '{"page": 1, "line": 3}'::jsonb)));
insert into _ops values ('bad_ref', jsonb_build_array(
  (select ops -> 0 from _ops where name = 'good'),
  jsonb_build_object('op', 'attach', 'to', 'r:missing', 'locator', '{"page": 1, "line": 9}'::jsonb)));
insert into _ops values ('number_money', jsonb_build_array(
  jsonb_set((select ops -> 0 from _ops where name = 'good'), '{txn,amount_minor}', '5000'::jsonb)));

select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_a'), tests.id('s1'),
  (select ops from _ops where name = 'good'), '2027-01-16'), '22023', null, 'a stored (not extracting) source is not written');
select ok(public.source_move(tests.id('biz_a'), tests.id('s1'), 'stored', 'extracting', null), 'stored → extracting');
select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_b'), tests.id('s1'),
  (select ops from _ops where name = 'good'), '2027-01-16'), 'P0002', null,
  'SEC-26: the source must belong to the business named');
select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_a'), tests.id('s1'),
  (select ops from _ops where name = 'bad_ref'), '2027-01-16'), '22023', null, 'one bad op fails the batch');
select is((select count(*)::int from public.transactions where external_ref = 'B20T1'), 0,
  'all-or-nothing: the good insert before the bad op was rolled back');
select is((select status::text from public.sources where id = tests.id('s1')), 'extracting',
  'all-or-nothing: the source is still extracting');
select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_a'), tests.id('s1'),
  (select ops from _ops where name = 'number_money'), '2027-01-16'), '22023', null,
  'invariant 3: an amount sent as a JSON number is refused');

select public.books_write_batch(tests.id('biz_a'), tests.id('s1'), (select ops from _ops where name = 'good'), '2027-01-16') as w1 \gset
select is((:'w1'::jsonb ->> 'inserted')::int, 3, 'three rows inserted');
select is((:'w1'::jsonb ->> 'attached')::int, 1, 'one proof attached to a stored row');
select is((select count(*)::int from public.transaction_sources where source_id = tests.id('s1')), 4,
  'invariant 5: every inserted row has its proof, plus the attached one');
select results_eq(
  $$ select status::text, retention_delete_after::text, parsed_at is not null from public.sources where id = tests.id('s1') $$,
  $$ values ('extracted', '2027-01-16', true) $$, 'the source is extracted with its retention date (D3)');
select is((select count(distinct transfer_group_id)::int from public.transactions
            where business_id = tests.id('biz_a') and amount_minor = 20000 and kind = 'transfer'
              and id in (select transaction_id from public.transaction_sources where source_id = tests.id('s1'))), 1,
  'a g: ref gives both legs one transfer group (invariant 6)');
reset role;
set constraints all immediate;
select pass('the deferred proof and transfer-pair checks pass at commit');
set constraints all deferred;
select tests.authenticate_service();
select is((public.books_write_batch(tests.id('biz_a'), tests.id('s1'), (select ops from _ops where name = 'good'),
                                    '2027-01-16') ->> 'already')::boolean, true, 'a rerun writes nothing (invariant 8)');
select is((select count(*)::int from public.transactions where external_ref in ('B20T1', 'B20T2')), 2,
  'still one row per provider ID after the rerun');
select ok((public.wa_source_link(tests.id('s1')) ->> 'finished_at') is not null, 'the write finishes the source link');

-- ---------------------------------------------------------------- password question (D2)
select public.source_create(tests.id('biz_a'), tests.id('m3'), 'UG.up1', 'airtel_statement',
                            'application/pdf', 2000, :'sha3', :'path3') ->> 'source_id' as s3 \gset
select throws_ok(format('select public.wa_password_ask(%L, %L)', tests.id('biz_a'), :'s3'), '22023', null,
  'only a needs_password source can be asked about');
select ok(public.source_move(tests.id('biz_a'), :'s3', 'received', 'stored', null)
          and public.source_move(tests.id('biz_a'), :'s3', 'stored', 'needs_password', null), 'received → stored → needs_password');
select is(public.wa_password_ask(tests.id('biz_a'), :'s3'),
          jsonb_build_object('wa_user_id', 'UG.up1', 'replaced', null), 'the contact is asked once');
select is((public.wa_password_get('UG.up1') ->> 'attempts')::int, 0, 'no try yet');
select results_eq(
  format($$ select public.wa_password_try('UG.up1', %L) union all select public.wa_password_try('UG.up1', %L)
            union all select public.wa_password_try('UG.up1', %L) union all select public.wa_password_try('UG.up1', %L) $$,
         :'s3', :'s3', :'s3', :'s3'),
  $$ values (1), (2), (3), (null::int) $$, 'three tries, then no more (D2)');
select ok(public.wa_password_clear('UG.up1', :'s3'), 'clear removes the question');
select is(public.wa_password_get('UG.up1'), null, 'nothing is pending afterwards');

-- ---------------------------------------------------------------- summary batching (D5)
select is(public.wa_summary_claim(tests.id('biz_a'), '60 seconds') ->> 'status', 'busy',
  'busy while a source is unfinished or finished within the quiet time');
select ok(public.wa_source_finish(tests.id('biz_a'), :'s3', null, true), 'a failed source is finished and already told');
select ok(not public.wa_source_finish(tests.id('biz_b'), :'s3', null, true), 'SEC-26: another business cannot finish it');
select public.wa_summary_claim(tests.id('biz_a'), '0 seconds') as sc \gset
select results_eq(
  format($$ select %L::jsonb ->> 'status', jsonb_array_length(%L::jsonb -> 'items'), %L::jsonb #>> '{items,0,source_id}' $$, :'sc', :'sc', :'sc'),
  format($$ values ('claimed', 1, %L) $$, tests.id('s1')),
  'one item: the read statement (the duplicate and the failed file were answered directly)');
select is(public.wa_summary_claim(tests.id('biz_a'), '0 seconds') ->> 'claim', :'sc'::jsonb ->> 'claim',
  'an unfinished claim is returned again (same reply key)');
select ok(public.wa_summary_done((:'sc'::jsonb ->> 'claim')::uuid) = 1
          and public.wa_summary_claim(tests.id('biz_a'), '0 seconds') ->> 'status' = 'empty',
  'after done, nothing is left to summarise');

-- ---------------------------------------------------------------- onboarding hand-off (D10)
select results_eq($$ values (public.wa_onboarding_activate('UG.up1')), (public.wa_onboarding_activate('UG.up1')),
                            (public.wa_onboarding_activate('UG.up2')) $$,
  $$ values (true), (false), (false) $$, 'first_upload → active once; other states are left alone');
reset role;

-- ---------------------------------------------------------------- users see nothing of it
select tests.authenticate_as(tests.id('a_owner'));
select throws_ok('select count(*) from private.wa_source_links', '42501', null, 'an owner cannot read the link table');
reset role;

select * from finish();
rollback;
