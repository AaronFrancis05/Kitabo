-- Every edit of a transaction lands in audit_log with only the changed columns (domain.md §5),
-- the actor from the JWT, and money as strings (invariant 3). No path can skip it.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(12);

select tests.authenticate_as(tests.id('a_accountant'));
select lives_ok($$update public.transactions set status = 'confirmed' where id = tests.id('a_fee')$$,
                'the accountant answers a review item');
reset role;
select set_config('request.jwt.claims', '', true);

create temp table _audit on commit drop as
  select * from public.audit_log where action = 'transaction.updated' and entity_id = tests.id('a_fee')::text;
select is((select count(*)::int from _audit), 1, 'one audit row for one edit');
select is((select actor_id from _audit), tests.id('a_accountant'), 'the actor comes from the JWT');
select is((select actor_kind from _audit), 'user', 'recorded as a user action');
select is((select before from _audit), '{"status": "needs_review"}'::jsonb, 'before holds only the changed column');
select is((select after from _audit), '{"status": "confirmed"}'::jsonb, 'after holds only the changed column');

update public.transactions set status = status where id = tests.id('a_fee');
select is((select count(*)::int from public.audit_log where action = 'transaction.updated' and entity_id = tests.id('a_fee')::text), 1,
          'an update that changes nothing writes nothing');

update public.transactions set amount_minor = 9007199254740993 where id = tests.id('a_sale');
select is((select actor_kind from public.audit_log where entity_id = tests.id('a_sale')::text), 'system',
          'a system path is recorded as system');
select is((select after ->> 'amount_minor' from public.audit_log where entity_id = tests.id('a_sale')::text), '9007199254740993',
          'the amount is recorded exactly');
select is((select jsonb_typeof(after -> 'amount_minor') from public.audit_log where entity_id = tests.id('a_sale')::text), 'string',
          'money in audit JSON is a string (invariant 3)');

select is(tests.attempt_as('a_owner', 'A', $$insert into public.audit_log (business_id, actor_kind, action, entity) values ({biz}, 'system', 'transaction.updated', 'transaction')$$),
          'denied', 'a user cannot write audit_log directly');
select is((select count(*)::int from public.audit_log where entity = 'transaction' and before ? 'updated_at'), 0,
          'updated_at is not noise in the audit');

select * from finish();
rollback;
