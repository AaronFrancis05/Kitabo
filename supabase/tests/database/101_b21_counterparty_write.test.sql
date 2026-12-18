-- B21 · books_write_batch stores counterparties by phone hash or name key
-- (plans/B21-review-loop.md D6; domain.md §9; invariants 1, 8, 12).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

-- Two extracting sources of business A, one of B.
do $$
declare
  v_n   text;
  v_biz uuid;
  v_id  uuid;
begin
  foreach v_n in array array['a_s1', 'a_s2', 'b_s1'] loop
    v_biz := tests.id('biz_' || left(v_n, 1));
    insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
    values (v_biz, 'airtel_statement', v_biz || '/' || gen_random_uuid() || '.pdf',
            encode(sha256(convert_to('b21 ' || v_n, 'UTF8')), 'hex'), 'application/pdf', 100, 'whatsapp')
    returning id into v_id;
    update public.sources set status = 'stored' where id = v_id;
    update public.sources set status = 'extracting' where id = v_id;
    insert into _t values (v_n, v_id);
  end loop;
end;
$$;

-- An insert op for tenant t with a counterparty object (or none).
create function pg_temp.op(p_t text, p_ref text, p_xref text, p_cp jsonb) returns jsonb language sql as $$
  select jsonb_build_object('op', 'insert', 'ref', p_ref, 'locator', '{"page": 1, "line": 1}'::jsonb,
    'txn', jsonb_build_object('account_id', tests.id(p_t || '_mtn'), 'kind', 'sale', 'direction', 'in',
      'amount_minor', '5000', 'currency', 'UGX', 'occurred_at', '2026-12-10T09:00:00+03:00', 'external_ref', p_xref,
      'confidence_bp', 6000, 'status', 'needs_review', 'extractor_version', 'airtel_pdf@1', 'prompt_version', 'none')
      || case when p_cp is null then '{}'::jsonb else jsonb_build_object('counterparty', p_cp) end)
$$;
select repeat('1', 64) as kp, repeat('2', 64) as kn \gset

select plan(14);

select tests.authenticate_service();
select public.books_write_batch(tests.id('biz_a'), tests.id('a_s1'), jsonb_build_array(
  pg_temp.op('a', 'r:1', 'B21-1', jsonb_build_object('key', :'kp', 'by', 'phone', 'display_name', 'Mukasa', 'phone_masked', '2567XXXXX123')),
  pg_temp.op('a', 'r:2', 'B21-2', jsonb_build_object('key', :'kp', 'by', 'phone', 'phone_masked', '2567XXXXX123')),
  pg_temp.op('a', 'r:3', 'B21-3', jsonb_build_object('key', :'kn', 'by', 'name', 'display_name', '  Nakato Grace  ')),
  pg_temp.op('a', 'r:4', 'B21-4', null)), '2027-01-16') as w1 \gset
select is((:'w1'::jsonb ->> 'counterparties')::int, 2, 'batch 1 creates 2 counterparties (one phone, one name)');

select public.books_write_batch(tests.id('biz_a'), tests.id('a_s2'), jsonb_build_array(
  pg_temp.op('a', 'r:1', 'B21-5', jsonb_build_object('key', :'kp', 'by', 'phone', 'phone_masked', '2567XXXXX123')),
  pg_temp.op('a', 'r:2', 'B21-6', jsonb_build_object('key', :'kn', 'by', 'name', 'display_name', 'NAKATO GRACE'))), '2027-01-16') as w2 \gset
select is((:'w2'::jsonb ->> 'counterparties')::int, 0, 'batch 2 reuses both (invariant 8)');
reset role;

select is((select count(*)::int from public.counterparties where business_id = tests.id('biz_a') and phone_hash = :'kp'), 1,
  'one row for the phone key across two batches');
select is((select count(*)::int from public.counterparties where business_id = tests.id('biz_a') and name_key = :'kn'), 1,
  'one row for the name key across two batches');
select is((select count(distinct counterparty_id)::int from public.transactions
            where business_id = tests.id('biz_a') and external_ref in ('B21-1', 'B21-2', 'B21-5')), 1,
  'every row from the same phone points at one counterparty');
select is((select count(distinct counterparty_id)::int from public.transactions
            where business_id = tests.id('biz_a') and external_ref in ('B21-3', 'B21-6')), 1,
  'every row from the same name key points at one counterparty');
select ok((select counterparty_id is null from public.transactions where business_id = tests.id('biz_a') and external_ref = 'B21-4'),
  'a row with no counterparty stays without one');
select is((select display_name from public.counterparties where business_id = tests.id('biz_a') and phone_hash = :'kp'), 'Mukasa',
  'the first name seen is kept');
select is((select display_name from public.counterparties where business_id = tests.id('biz_a') and name_key = :'kn'), 'Nakato Grace',
  'the display name is trimmed');

-- Tenant isolation: the same key in business B is B's own row.
select tests.authenticate_service();
select public.books_write_batch(tests.id('biz_b'), tests.id('b_s1'), jsonb_build_array(
  pg_temp.op('b', 'r:1', 'B21-7', jsonb_build_object('key', :'kp', 'by', 'phone', 'phone_masked', '2567XXXXX123'))), '2027-01-16') as w3 \gset
reset role;
select is((select c.business_id from public.transactions t join public.counterparties c on c.id = t.counterparty_id
            where t.external_ref = 'B21-7'), tests.id('biz_b'),
  'invariant 1: the same key in another business gets that business''s own counterparty');

-- Bad shapes are refused and roll back the batch.
do $$
declare v_id uuid;
begin
  insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
  values (tests.id('biz_a'), 'airtel_statement', tests.id('biz_a') || '/' || gen_random_uuid() || '.pdf',
          repeat('9', 64), 'application/pdf', 100, 'whatsapp') returning id into v_id;
  update public.sources set status = 'stored' where id = v_id;
  update public.sources set status = 'extracting' where id = v_id;
  insert into _t values ('a_s3', v_id);
end;
$$;
select tests.authenticate_service();
select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_a'), tests.id('a_s3'),
  jsonb_build_array(pg_temp.op('a', 'r:1', 'B21-8', jsonb_build_object('key', '+256712345123', 'by', 'phone', 'phone_masked', '2567XXXXX123'))),
  '2027-01-16'), '22023', null, 'invariant 12: a raw phone is not a key');
select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_a'), tests.id('a_s3'),
  jsonb_build_array(pg_temp.op('a', 'r:1', 'B21-8', jsonb_build_object('key', :'kn', 'by', 'name', 'display_name', 'X', 'phone_masked', '2567XXXXX123'))),
  '2027-01-16'), '22023', null, 'a name counterparty carries no phone');
select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_a'), tests.id('a_s3'),
  jsonb_build_array(pg_temp.op('a', 'r:1', 'B21-8', jsonb_build_object('key', :'kn', 'by', 'email', 'display_name', 'X'))),
  '2027-01-16'), '22023', null, 'counterparty.by is phone or name');
select throws_ok(format('select public.books_write_batch(%L, %L, %L, %L)', tests.id('biz_a'), tests.id('a_s3'),
  jsonb_build_array(jsonb_set(pg_temp.op('a', 'r:1', 'B21-8', jsonb_build_object('key', :'kn', 'by', 'name', 'display_name', 'X')),
                              '{txn,counterparty_id}', to_jsonb(tests.id('a_cp')))),
  '2027-01-16'), '22023', null, 'counterparty and counterparty_id are exclusive');
reset role;

select * from finish();
rollback;
