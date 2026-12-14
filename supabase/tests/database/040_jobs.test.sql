-- B07 · queues, job_* functions, job_failures (ADR-0003, ADR-0015, flows §11).
begin;
\ir ../helpers/auth.psql

select plan(42);

-- Queues exist.
select set_eq($$ select queue_name from pgmq.list_queues() $$,
  array['ingest', 'extract', 'notify', 'payments', 'scheduled'], 'the five queues exist');

-- Fence: the pgmq schema and the infra table are closed to every API role (ADR-0003 §3, ADR-0015).
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role)
   where has_schema_privilege(r.role, 'pgmq', 'usage')
), 'no API role has USAGE on schema pgmq');
select ok((select relrowsecurity from pg_class where oid = 'private.job_failures'::regclass), 'job_failures has RLS on');
select is((select count(*)::int from pg_policy where polrelid = 'private.job_failures'::regclass), 0, 'job_failures has no policies (deny-all)');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
   where has_table_privilege(r.role, 'private.job_failures', p.priv)
), 'anon, authenticated and service_role have no table privilege on job_failures');

-- Every private.job_* is a fenced definer; every public.job_* is an invoker wrapper.
select ok(not exists (
  select 1 from pg_proc where pronamespace = 'private'::regnamespace and proname like 'job\_%' and proname <> 'job_queue_ok'
     and not (prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner) = 'kitabo_definer')
), 'every private.job_* is SECURITY DEFINER, search_path = '''', owned by kitabo_definer');
select ok(not exists (
  select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like 'job\_%'
     and (prosecdef or not proconfig @> array['search_path=""'])
), 'every public.job_* is SECURITY INVOKER with search_path = ''''');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname like 'job\_%'), 7,
  'seven public job wrappers');

-- Grants: anon and authenticated can execute none of them; service_role can execute the wrappers.
select ok(not exists (
  select 1 from pg_proc p, (values ('anon'), ('authenticated')) r(role)
   where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'job\_%'
     and has_function_privilege(r.role, p.oid, 'execute')
), 'anon and authenticated cannot execute any job_* function');
select ok(not exists (
  select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'job\_%'
     and not has_function_privilege('service_role', p.oid, 'execute')
), 'service_role can execute every public job wrapper');
select ok(not has_function_privilege('service_role', 'private.job_peek(text,bigint)', 'execute'), 'service_role cannot call job_peek');

-- An authenticated user is refused at the door.
select tests.authenticate_as(tests.create_user('jobs@example.test'));
select throws_ok($$ select public.job_enqueue('ingest', 'system.ping', '{}') $$, '42501', null, 'authenticated cannot enqueue');
select throws_ok($$ select * from public.job_read('ingest', 30, 1) $$, '42501', null, 'authenticated cannot read jobs');
select throws_ok($$ select * from private.job_failures $$, '42501', null, 'authenticated cannot read job_failures');
reset role;
set local role anon;
select throws_ok($$ select public.job_enqueue('ingest', 'system.ping', '{}') $$, '42501', null, 'anon cannot enqueue');
reset role;

-- Input checks.
set local role service_role;
select throws_ok($$ select public.job_enqueue('nope', 'system.ping', '{}') $$, '22023', null, 'an unknown queue is refused');
select throws_ok($$ select public.job_enqueue('ingest', 'Bad Type', '{}') $$, '22023', null, 'a bad job type is refused');
select throws_ok($$ select public.job_enqueue('ingest', 'system.ping', '[1]') $$, '22023', null, 'a non-object payload is refused');
select throws_ok($$ select public.job_enqueue('ingest', 'system.ping', jsonb_build_object('x', repeat('a', 5000))) $$, '22023', null, 'a payload over 4 KiB is refused');
select throws_ok($$ select * from public.job_read('ingest', 0, 1) $$, '22023', null, 'vt 0 is refused');
reset role;

-- Enqueue inside a transaction that rolls back leaves no message (D4).
savepoint before_enqueue;
select private.job_enqueue('extract', 'system.ping', '{"n": 1}');
rollback to savepoint before_enqueue;
select is((select count(*)::int from pgmq.q_extract), 0, 'an enqueue that rolls back leaves no message');

-- Enqueue, read, ack (queued → running → done).
set local role service_role;
select public.job_enqueue('ingest', 'system.ping', '{"business_id": "00000000-0000-4000-8000-000000000001", "n": 1}') as m1 \gset
select results_eq(
  format($$ select msg_id, read_ct, job_type, payload ->> 'n' from public.job_read('ingest', 30, 5) $$),
  format($$ values (%s::bigint, 1, 'system.ping'::text, '1'::text) $$, :m1),
  'read returns the job with read_ct 1, its type and its payload');
select is((select count(*)::int from public.job_read('ingest', 30, 5)), 0, 'a read job is hidden for vt seconds');
select ok(public.job_ack('ingest', :m1), 'ack deletes the job');
select ok(not public.job_ack('ingest', :m1), 'a second ack is a no-op');

-- Retry later (running → queued with backoff).
select public.job_enqueue('ingest', 'system.ping', '{"n": 2}') as m2 \gset
select count(*) from public.job_read('ingest', 30, 5);
select ok(public.job_retry_later('ingest', :m2, 120), 'retry_later sets the visibility timeout');
reset role;
select ok((select vt >= now() + interval '119 seconds' from pgmq.q_ingest where msg_id = :m2), 'the retried job is hidden for the backoff');

-- Defer: same payload, new message, read_ct 0, original gone (D10, invariant 15).
set local role service_role;
select public.job_defer('ingest', :m2, 600) as m3 \gset
reset role;
select ok(:m3 <> :m2, 'defer creates a new message');
select is((select read_ct from pgmq.q_ingest where msg_id = :m3), 0, 'the deferred message starts at read_ct 0');
select ok((select vt >= now() + interval '599 seconds' from pgmq.q_ingest where msg_id = :m3), 'the deferred message is hidden for the delay');
select is((select message -> 'payload' ->> 'n' from pgmq.q_ingest where msg_id = :m3), '2', 'the deferred message keeps the payload');
select is((select count(*)::int from pgmq.q_ingest where msg_id = :m2), 0, 'the original message is gone');
set local role service_role;
select is(public.job_defer('ingest', :m2, 600), null, 'deferring a gone message returns null');
reset role;

-- Dead letter (running → dead): archive, one failure row, one admin alert; twice stays at one.
set local role service_role;
select public.job_dead_letter('ingest', :m3, 'handler_failed', 'boom ' || repeat('x', 600)) as f1 \gset
select is(public.job_dead_letter('ingest', :m3, 'handler_failed', 'again'), :'f1'::uuid, 'a second dead_letter returns the same failure id');
reset role;
select is((select count(*)::int from private.job_failures where queue = 'ingest' and msg_id = :m3), 1, 'exactly one job_failures row');
select is((select count(*)::int from pgmq.q_notify where message ->> 'type' = 'admin_alert' and message -> 'payload' ->> 'failure_id' = :'f1'), 1,
  'exactly one admin_alert job carries the failure id');
select ok(exists (select 1 from pgmq.a_ingest where msg_id = :m3) and not exists (select 1 from pgmq.q_ingest where msg_id = :m3),
  'the dead message is archived');
select ok((select char_length(error_detail) = 500 and job_type = 'system.ping' and read_ct = 0 from private.job_failures where id = :'f1'),
  'error_detail is cut to 500 characters; job type and read_ct are kept');

-- Admin retry (dead → queued), once.
set local role service_role;
select public.job_retry_dead(:'f1') as m4 \gset
select is(public.job_retry_dead(:'f1'), null, 'a second retry_dead is a no-op');
reset role;
select is((select message -> 'payload' ->> 'n' from pgmq.q_ingest where msg_id = :m4), '2', 'retry_dead re-queues the payload');
select ok((select retried_at is not null from private.job_failures where id = :'f1'), 'retried_at is stamped');

-- A dead admin_alert raises no further alert (no loop).
select private.job_enqueue('notify', 'admin_alert', '{"failure_id": "00000000-0000-4000-8000-000000000002"}') as m5 \gset
select private.job_dead_letter('notify', :m5, 'handler_failed', null);
select is((select count(*)::int from pgmq.q_notify where message ->> 'type' = 'admin_alert'), 1, 'a dead admin_alert queues no new alert');

select * from finish();
rollback;
