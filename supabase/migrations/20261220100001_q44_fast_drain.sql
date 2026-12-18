-- Q44 · a guarded 5-second drain tick (ADR-0020, amends ADR-0003 item 4).
-- pg_cron checks the queues every 5 s, which is cheap, and POSTs the signed drain only when a
-- message is due (vt <= now). An idle system makes no pg_net request, so Vercel is never invoked.
-- A deferred or backing-off message has a future vt, so it can't cause a hot loop.

-- True when any queue holds a message that a drain could read right now. clock_timestamp(), not
-- now(): pgmq stamps vt with the clock too, and now() is frozen for the whole transaction.
create function private.jobs_ready()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from pgmq.q_ingest    where vt <= pg_catalog.clock_timestamp())
      or exists (select 1 from pgmq.q_extract   where vt <= pg_catalog.clock_timestamp())
      or exists (select 1 from pgmq.q_notify    where vt <= pg_catalog.clock_timestamp())
      or exists (select 1 from pgmq.q_payments  where vt <= pg_catalog.clock_timestamp())
      or exists (select 1 from pgmq.q_scheduled where vt <= pg_catalog.clock_timestamp());
$$;

-- The cron job's command: the signed kick (B07, SEC-36) when work is due, otherwise nothing.
-- Returns the pg_net request id, or null when nothing was sent.
create function private.drain_kick_if_ready()
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.jobs_ready() then
    return private.drain_kick();
  end if;
  return null;
end;
$$;

-- Only postgres (which owns the cron jobs) runs these, like drain_kick (B07).
revoke execute on function private.jobs_ready(), private.drain_kick_if_ready()
  from public, anon, authenticated, service_role;

-- Every 5 s (V99: pg_cron 1.6.4 takes '[1-59] seconds'). Scheduling by name replaces the B07 job.
select cron.schedule('kitabo-drain', '5 seconds', 'select private.drain_kick_if_ready()');

-- A 5 s tick writes ~17,280 run rows a day and Supabase never purges them (V99): keep 2 days.
select cron.schedule('kitabo-cron-purge', '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '2 days'$$);
