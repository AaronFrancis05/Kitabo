-- sources: 4 roles × select/insert/update/delete × own (A) and other (B) tenant (SEC-13).
-- Files arrive only through system paths; members who see the books can see where they came from.
-- Also: the storage path rule (SEC-30), file de-duplication (domain.md §7) and flows.md §10.
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(41);

--                    table      op        tenant  owner/staff/accountant/viewer
select tests.matrix('sources', 'select', 'A', 'YYYN', $$select 1 from public.sources where business_id = {biz}$$);
select tests.matrix('sources', 'select', 'B', 'NNNN', $$select 1 from public.sources where business_id = {biz}$$);
select tests.matrix('sources', 'insert', 'A', 'NNNN', $$insert into public.sources (business_id, kind, mime, received_via) values ({biz}, 'receipt_image', 'image/jpeg', 'web')$$);
select tests.matrix('sources', 'insert', 'B', 'NNNN', $$insert into public.sources (business_id, kind, mime, received_via) values ({biz}, 'receipt_image', 'image/jpeg', 'web')$$);
select tests.matrix('sources', 'update', 'A', 'NNNN', $$update public.sources set error = 'x' where business_id = {biz}$$);
select tests.matrix('sources', 'update', 'B', 'NNNN', $$update public.sources set error = 'x' where business_id = {biz}$$);
select tests.matrix('sources', 'delete', 'A', 'NNNN', $$delete from public.sources where business_id = {biz}$$);
select tests.matrix('sources', 'delete', 'B', 'NNNN', $$delete from public.sources where business_id = {biz}$$);

select is(tests.attempt_as('service', 'A', $$insert into public.sources (business_id, kind, mime, received_via) values ({biz}, 'receipt_image', 'image/jpeg', 'whatsapp')$$),
          'allowed', 'the service role records an incoming file');

-- SEC-30: the path is <business_id>/<uuid>[.ext].
select throws_ok($$insert into public.sources (business_id, kind, storage_path, sha256, mime, received_via)
                   values (tests.id('biz_a'), 'receipt_image', tests.id('biz_b') || '/' || gen_random_uuid() || '.jpg',
                           repeat('a', 64), 'image/jpeg', 'web')$$,
                 '23514', null, 'a file cannot be stored under another business''s folder');
select throws_ok($$insert into public.sources (business_id, kind, storage_path, sha256, mime, received_via)
                   values (tests.id('biz_a'), 'receipt_image', tests.id('biz_a') || '/../secrets.jpg',
                           repeat('a', 64), 'image/jpeg', 'web')$$,
                 '23514', null, 'a path is never user-chosen');

-- domain.md §7: the same file twice is a duplicate, not a second source.
select throws_ok($$insert into public.sources (business_id, kind, storage_path, sha256, mime, received_via)
                   select business_id, kind, business_id || '/' || gen_random_uuid(), sha256, mime, 'web'
                     from public.sources where id = tests.id('a_src')$$,
                 '23505', null, 'the same sha256 cannot be stored twice in a business');
select lives_ok($$insert into public.sources (business_id, kind, sha256, mime, received_via, status)
                  select business_id, kind, sha256, mime, 'web', 'duplicate'
                    from public.sources where id = tests.id('a_src')$$,
                'a repeat upload is recorded as a duplicate');

-- flows.md §10.
select throws_ok($$insert into public.sources (business_id, kind, storage_path, sha256, mime, received_via, status)
                   values (tests.id('biz_a'), 'receipt_image', tests.id('biz_a') || '/' || gen_random_uuid(),
                           repeat('b', 64), 'image/jpeg', 'web', 'stored')$$,
                 '23514', null, 'a source starts as received');
select throws_ok($$update public.sources set status = 'extracting' where id = tests.id('a_src')$$,
                 '23514', null, 'extracted → extracting is not an edge');
select lives_ok($$update public.sources set status = 'purged' where id = tests.id('a_src')$$,
                'extracted → purged is an edge');
select throws_ok($$insert into public.sources (business_id, kind, mime, received_via) values (tests.id('biz_a'), 'receipt_image', 'image/jpeg', 'web');
                   update public.sources set status = 'stored' where business_id = tests.id('biz_a') and status = 'received'$$,
                 '23514', null, 'a source cannot be stored without its path and sha256');

select * from finish();
rollback;
