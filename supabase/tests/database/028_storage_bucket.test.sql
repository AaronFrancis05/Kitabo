-- The private `sources` bucket (SEC-30): 4 roles × select/insert/update/delete × own (A) and other (B)
-- tenant, on storage.objects. Only the system writes; members who see the books read their own folder.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();

insert into storage.objects (bucket_id, name) values
  ('sources', tests.id('biz_a') || '/' || gen_random_uuid() || '.pdf'),
  ('sources', tests.id('biz_b') || '/' || gen_random_uuid() || '.pdf'),
  ('sources', 'not-a-uuid/' || gen_random_uuid() || '.pdf');

select plan(35);

select is((select public from storage.buckets where id = 'sources'), false, 'the sources bucket is private');

--                    table              op        tenant  owner/staff/accountant/viewer
select tests.matrix('storage sources', 'select', 'A', 'YYYN', $$select 1 from storage.objects where bucket_id = 'sources' and name like {biz} || '/%'$$);
select tests.matrix('storage sources', 'select', 'B', 'NNNN', $$select 1 from storage.objects where bucket_id = 'sources' and name like {biz} || '/%'$$);
select tests.matrix('storage sources', 'insert', 'A', 'NNNN', $$insert into storage.objects (bucket_id, name) values ('sources', {biz} || '/' || gen_random_uuid())$$);
select tests.matrix('storage sources', 'insert', 'B', 'NNNN', $$insert into storage.objects (bucket_id, name) values ('sources', {biz} || '/' || gen_random_uuid())$$);
select tests.matrix('storage sources', 'update', 'A', 'NNNN', $$update storage.objects set metadata = '{}' where bucket_id = 'sources' and name like {biz} || '/%'$$);
select tests.matrix('storage sources', 'update', 'B', 'NNNN', $$update storage.objects set metadata = '{}' where bucket_id = 'sources' and name like {biz} || '/%'$$);
select tests.matrix('storage sources', 'delete', 'A', 'NNNN', $$delete from storage.objects where bucket_id = 'sources' and name like {biz} || '/%'$$);
select tests.matrix('storage sources', 'delete', 'B', 'NNNN', $$delete from storage.objects where bucket_id = 'sources' and name like {biz} || '/%'$$);

select is(tests.attempt_as('a_owner', 'A', $$select 1 from storage.objects where name like 'not-a-uuid/%'$$),
          'denied', 'an object outside a business folder is invisible (and the policy does not error on it)');
select is(tests.attempt_as('anon', 'A', $$select 1 from storage.objects where bucket_id = 'sources'$$),
          'denied', 'anon reads nothing from the bucket');

select * from finish();
rollback;
