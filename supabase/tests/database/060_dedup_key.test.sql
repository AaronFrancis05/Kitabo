-- B16 · the de-duplication key of ADR-0017 (invariant 8, domain.md §7, §8).
-- Key: (business_id, account_id, external_ref, direction, ref_leg) where external_ref is not null,
-- and the three key columns are fixed once a row is stored. Writes run as the table owner (a system path).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

-- One row with a provider ID, plus its proof. Defaults: 1,000 out on tenant a's MTN wallet, leg main.
create function tests.ref_txn(
  p_ref       text,
  p_direction public.txn_direction default 'out',
  p_leg       public.txn_ref_leg   default 'main',
  p_amount    bigint               default 1000,
  p_account   uuid                 default null
)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at,
                                   confidence_bp, status, extractor_version, prompt_version, external_ref, ref_leg)
  values (tests.id('biz_a'), coalesce(p_account, tests.id('a_mtn')),
          case p_leg when 'fee' then 'fee' else 'expense' end::public.txn_kind,
          p_direction, p_amount, 'UGX', '2026-03-05 12:00+03', 5000, 'needs_review', 'test@1', 'none', p_ref, p_leg)
  returning id into v_id;
  insert into public.transaction_sources (business_id, transaction_id, source_id, locator)
  values (tests.id('biz_a'), v_id, tests.id('a_src'), '{"page": 3, "line": 1}');
  return v_id;
end;
$$;

select plan(13);

select has_column('public', 'transactions', 'ref_leg', 'transactions has ref_leg');
select col_has_default('public', 'transactions', 'ref_leg', 'ref_leg has a default');
select is((select ref_leg::text from public.transactions where id = tests.id('a_sale')), 'main',
          'rows stored before B16 are main legs');

-- V76: one ID, two real movements (T12 + T13 shape: same account and ID, money out then back in).
select lives_ok($$select tests.ref_txn('T12-REF', 'out', p_amount => 50000)$$, 'T12 shape: the out movement is stored');
select lives_ok($$select tests.ref_txn('T12-REF', 'in',  p_amount => 50000)$$, 'T13 shape: the in movement with the same ID is stored too');

-- domain.md §8: a movement and the fee split out of it share the ID and direction.
select lives_ok($$select tests.ref_txn('FEE-REF', 'out', 'main', 100000)$$, 'the main leg is stored');
select lives_ok($$select tests.ref_txn('FEE-REF', 'out', 'fee', 1500)$$, 'its fee leg with the same ID and direction is stored');

-- The same account, ID, direction and leg is the same event.
select throws_ok($$select tests.ref_txn('T12-REF', 'out', p_amount => 50000)$$, '23505', null,
                 'the same account, ID, direction and leg is rejected');
select lives_ok($$select tests.ref_txn('T12-REF', 'out', p_amount => 50000, p_account => tests.id('a_cash'))$$,
                'the same ID on another account is stored');

-- ADR-0017: the key columns are fixed after insert (a review changes kind and category only).
select throws_ok($$update public.transactions set external_ref = 'OTHER' where external_ref = 'FEE-REF' and ref_leg = 'main'$$,
                 '23514', null, 'external_ref cannot change');
select throws_ok($$update public.transactions set direction = 'in' where external_ref = 'FEE-REF' and ref_leg = 'main'$$,
                 '23514', null, 'direction cannot change');
select throws_ok($$update public.transactions set ref_leg = 'fee' where id = tests.id('a_sale')$$,
                 '23514', null, 'ref_leg cannot change');
select lives_ok($$update public.transactions set kind = 'stock_purchase' where external_ref = 'FEE-REF' and ref_leg = 'main'$$,
                'kind still can change');

select * from finish();
rollback;
