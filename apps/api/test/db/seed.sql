-- Seeds two tenants for apps/api integration tests (B06). Run by test/db/helpers.ts through psql
-- in the local db container, with every id passed in as a psql variable, so runs never collide.
-- Users already exist: they signed up through local GoTrue. Local stack only; never remote.
\set ON_ERROR_STOP on
begin;

insert into public.profiles (id, phone_hash, phone_masked) values
  (:'a_owner',  'it-' || :'run' || '-a-owner',  '2567XXXXX101'),
  (:'a_viewer', 'it-' || :'run' || '-a-viewer', '2567XXXXX102'),
  (:'b_owner',  'it-' || :'run' || '-b-owner',  '2567XXXXX201');

insert into public.businesses (id, name) values (:'biz_a', 'IT Shop A'), (:'biz_b', 'IT Shop B');

insert into public.memberships (business_id, profile_id, role) values
  (:'biz_a', :'a_owner',  'owner'),
  (:'biz_a', :'a_viewer', 'sacco_viewer'),
  (:'biz_b', :'b_owner',  'owner');

insert into public.accounts (id, business_id, kind, display_name) values
  (:'acc_a', :'biz_a', 'cash', 'Cash'),
  (:'acc_b', :'biz_b', 'cash', 'Cash');

insert into public.sources (id, business_id, kind, storage_path, sha256, mime, bytes, received_via, created_by) values
  (:'src_a', :'biz_a', 'momo_statement', :'biz_a' || '/' || :'src_a' || '.pdf',
   encode(sha256(convert_to('it a ' || :'run', 'UTF8')), 'hex'), 'application/pdf', 1234, 'whatsapp', :'a_owner'),
  (:'src_b', :'biz_b', 'momo_statement', :'biz_b' || '/' || :'src_b' || '.pdf',
   encode(sha256(convert_to('it b ' || :'run', 'UTF8')), 'hex'), 'application/pdf', 1234, 'whatsapp', :'b_owner');
update public.sources set status = 'stored'     where id in (:'src_a', :'src_b');
update public.sources set status = 'extracting' where id in (:'src_a', :'src_b');
update public.sources set status = 'extracted', parsed_at = now() where id in (:'src_a', :'src_b');

-- 2^53 + 1: a JSON number would round it to ...992 (V37, V53).
insert into public.transactions (id, business_id, account_id, kind, direction, amount_minor, currency, occurred_at,
                                 confidence_bp, status, extractor_version, prompt_version) values
  (:'txn_a', :'biz_a', :'acc_a', 'sale', 'in', 9007199254740993, 'UGX', '2026-03-03 09:00+03', 9500, 'confirmed', 'it@1', 'none'),
  (:'txn_b', :'biz_b', :'acc_b', 'sale', 'in', 25000,            'UGX', '2026-03-03 09:00+03', 9500, 'confirmed', 'it@1', 'none');
insert into public.transaction_sources (business_id, transaction_id, source_id, locator) values
  (:'biz_a', :'txn_a', :'src_a', '{"page": 1, "line": 1}'),
  (:'biz_b', :'txn_b', :'src_b', '{"page": 1, "line": 1}');

commit;
