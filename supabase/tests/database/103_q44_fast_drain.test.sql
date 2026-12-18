-- Q44 · the guarded 5-second drain tick (ADR-0020): kick only when a message is due.
begin;

select plan(14);

-- Fence: only the cron job's role (postgres) runs the guard (ADR-0003 item 3, as drain_kick in B07).
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('private.jobs_ready()'), ('private.drain_kick_if_ready()')) f(fn)
   where has_function_privilege(r.role, f.fn, 'execute')
), 'anon, authenticated and service_role cannot execute jobs_ready or drain_kick_if_ready');
select ok((select not prosecdef and proconfig @> array['search_path=""']
             from pg_proc where oid = 'private.jobs_ready()'::regprocedure), 'jobs_ready is SECURITY INVOKER with an empty search_path');
select ok((select not prosecdef and proconfig @> array['search_path=""']
             from pg_proc where oid = 'private.drain_kick_if_ready()'::regprocedure), 'drain_kick_if_ready is SECURITY INVOKER with an empty search_path');

-- The schedule.
select is((select schedule from cron.job where jobname = 'kitabo-drain'), '5 seconds', 'cron job kitabo-drain runs every 5 seconds');
select is((select command from cron.job where jobname = 'kitabo-drain'), 'select private.drain_kick_if_ready()', 'kitabo-drain calls the guarded kick');
select ok((select has_function_privilege(username, 'private.drain_kick_if_ready()', 'execute')
             from cron.job where jobname = 'kitabo-drain'), 'the cron job''s role can run the guarded kick');
select ok((select schedule = '17 3 * * *' and command like '%delete from cron.job_run_details%interval ''2 days''%'
             from cron.job where jobname = 'kitabo-cron-purge'), 'kitabo-cron-purge deletes run history older than 2 days, daily');

-- Both Vault secrets set, so an unguarded kick WOULD queue a request (rolled back, never sent).
select vault.create_secret('http://127.0.0.1:9/internal/jobs/drain', 'kitabo_drain_url');
select vault.create_secret(repeat('s', 64), 'kitabo_drain_secret');
delete from pgmq.q_ingest; delete from pgmq.q_extract; delete from pgmq.q_notify;
delete from pgmq.q_payments; delete from pgmq.q_scheduled;

-- Idle: nothing due → no request.
select ok(not private.jobs_ready(), 'empty queues: jobs_ready is false');
select count(*) as before_q from net.http_request_queue \gset
select is(private.drain_kick_if_ready(), null, 'empty queues: drain_kick_if_ready sends nothing (null)');
select is((select count(*)::int from net.http_request_queue), :before_q, 'empty queues: no pg_net request queued');

-- Only a future-vt message (deferred or backing off) → still idle, so no hot loop.
select pgmq.send('notify', '{"type":"wa.summary"}'::jsonb, 60);
select ok(not private.jobs_ready(), 'only a future-vt message: jobs_ready is false');
select is(private.drain_kick_if_ready(), null, 'only a future-vt message: no kick');

-- A visible message → one signed kick.
select pgmq.send('extract', '{"type":"books.extract"}'::jsonb);
select ok(private.jobs_ready(), 'a visible message: jobs_ready is true');
select private.drain_kick_if_ready() as req \gset
select ok((select url = 'http://127.0.0.1:9/internal/jobs/drain' and headers ? 'X-Kitabo-Signature'
             from net.http_request_queue where id = :req), 'a visible message: the guarded kick queues one signed POST');

select * from finish();
rollback;
