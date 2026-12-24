-- B24 · the Monday summary: table fence, queueing, facts, begin/finish/close, STOP and START
-- (ADR-0050, SEC-13, SEC-26, SEC-48; invariants 1, 3, 4, 8, 9, 13). 2026-03-09 is a Monday; the week before it
-- starts on 2026-03-02 and holds tests.seed_books()'s rows (3 March).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(110);

-- ================================================================ fixtures
insert into private.wa_contacts (wa_user_id) values ('UG.ao'), ('UG.as'), ('UG.bo'), ('UG.new');
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values
  ('UG.ao', 'active',       tests.id('biz_a'), tests.id('a_owner')),
  ('UG.as', 'active',       tests.id('biz_a'), tests.id('a_staff')),
  ('UG.bo', 'first_upload', tests.id('biz_b'), tests.id('b_owner'));
insert into public.consents (business_id, profile_id, kind, version) values
  (tests.id('biz_a'), tests.id('a_owner'), 'wa_templates', 'v1'),
  (tests.id('biz_a'), tests.id('a_staff'), 'wa_templates', 'v1'),
  (tests.id('biz_b'), tests.id('b_owner'), 'wa_templates', 'v1');
-- Other local rows (api-db runs leave shops behind) must not count: only our two shops stay switched on.
update public.businesses set weekly_summary_enabled = false where id not in (tests.id('biz_a'), tests.id('biz_b'));

create function pg_temp.inb(p_user text, p_key text) returns uuid language sql as $$
  insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
  values ('wamid.b24.' || p_key, p_user, '1', 'text', now(), '{}') returning id;
$$;
create function pg_temp.jobs(p_biz text) returns int language sql as $$
  select count(*)::int from pgmq.q_scheduled
   where message ->> 'type' = 'weekly.summary' and message -> 'payload' ->> 'business_id' = tests.id('biz_' || p_biz)::text;
$$;
create function pg_temp.st(p_biz text, p_week date default '2026-03-02') returns text language sql as $$
  select status || coalesce(':' || reason, '') || coalesce(':' || error_code, '')
    from public.weekly_summaries where business_id = tests.id('biz_' || p_biz) and week_start = p_week;
$$;
create function pg_temp.out_row(p_biz text, p_week text default '2026-03-02') returns private.outbound_messages language sql as $$
  select * from private.outbound_messages where idempotency_key = 'wk:' || tests.id('biz_' || p_biz) || ':' || p_week;
$$;
\set fig '{"income": "25000", "costs": "0", "profit": "25000", "waiting": 1, "waiting_total": "3500", "currency": "UGX", "domain_version": "t@1"}'

-- ================================================================ fence
create temp table _fns (name text) on commit drop;
insert into _fns values ('wa_start_recipient'), ('weekly_gate'), ('weekly_enqueue'), ('weekly_facts'), ('weekly_key'),
                        ('weekly_begin'), ('weekly_finish'), ('weekly_close'), ('weekly_set');
select is((select count(*)::int from pg_proc p join _fns f on f.name = p.proname where p.pronamespace = 'private'::regnamespace), 9,
  'the 9 private functions exist once each');
select ok((select bool_and(p.proowner = 'kitabo_definer'::regrole and coalesce('search_path=""' = any (p.proconfig), false)
                           and (p.prosecdef or p.proname = 'weekly_key'))
             from pg_proc p join _fns f on f.name = p.proname where p.pronamespace = 'private'::regnamespace),
  'they are owned by kitabo_definer with an empty search_path, and all but the pure key are SECURITY DEFINER');
select ok(not exists (select 1 from pg_proc p join _fns f on f.name = p.proname, (values ('anon'), ('authenticated')) r(role)
                       where has_function_privilege(r.role, p.oid, 'execute')),
  'anon and authenticated cannot execute any of them, nor a wrapper');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join _fns f on f.name = p.proname
            where p.pronamespace = 'public'::regnamespace and not p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')),
  array['weekly_begin', 'weekly_close', 'weekly_facts', 'weekly_finish', 'weekly_set'], 'service_role has the 5 invoker wrappers');
select ok(not has_function_privilege('service_role', 'private.weekly_enqueue(timestamptz)', 'execute')
          and not has_function_privilege('service_role', 'private.wa_start_recipient(uuid)', 'execute')
          and not has_function_privilege('service_role', 'private.weekly_gate(uuid)', 'execute'),
  'service_role cannot queue summaries or read the gate directly');
select ok(has_function_privilege('postgres', 'private.weekly_enqueue(timestamptz)', 'execute'), 'postgres (the pg_cron job owner) can queue');
select is((select schedule from cron.job where jobname = 'kitabo-weekly-summary'), '0 5-9 * * 1',
  'cron: Mondays 05:00 to 09:00 UTC, 08:00 to 12:00 in Kampala');

-- ================================================================ queueing (invariants 4, 8)
select is(private.weekly_enqueue('2026-03-09 07:59+03'), 0, 'before 08:00 on Monday: nothing');
select is(private.weekly_enqueue('2026-03-08 09:00+03'), 0, 'on Sunday: nothing');
select is(private.weekly_enqueue('2026-03-10 09:00+03'), 0, 'on Tuesday: nothing');
select is(private.weekly_enqueue('2026-03-09 20:00+03'), 0, 'from 20:00 on Monday: nothing');

update public.businesses set timezone = 'America/New_York' where id = tests.id('biz_b');
select is(private.weekly_enqueue('2026-03-09 08:00+03'), 1, 'at 08:00 in Kampala: only the Kampala shop (New York is still on Monday 01:00)');
select is(pg_temp.st('a'), 'queued', 'A has a queued row for the week from 2 March');
select is(private.weekly_enqueue('2026-03-09 08:00-04'), 1, 'at 08:00 in New York: its shop too, by its own timezone');
update public.businesses set timezone = 'Africa/Kampala' where id = tests.id('biz_b');
select is(pg_temp.st('b'), 'queued', 'B has its own row for the same week');
select is(private.weekly_enqueue('2026-03-09 09:00+03'), 0, 'the next hourly run adds nothing');
select is(pg_temp.jobs('a'), 1, 'queued twice, one job for A');
select is((select message -> 'payload' from pgmq.q_scheduled where message ->> 'type' = 'weekly.summary'
             and message -> 'payload' ->> 'business_id' = tests.id('biz_a')::text),
  jsonb_build_object('business_id', tests.id('biz_a'), 'week_start', '2026-03-02'), 'the job carries ids and the week only');

-- Who is left out when queueing.
update public.businesses set weekly_summary_enabled = false where id = tests.id('biz_a');
update public.consents set revoked_at = now() where business_id = tests.id('biz_b') and kind = 'wa_templates';
select is(private.weekly_enqueue('2026-03-16 08:00+03'), 0, 'switched off, or no opt-in: not queued');
update public.businesses set weekly_summary_enabled = true where id = tests.id('biz_a');
update private.wa_onboarding set state = 'new_number', business_id = null, profile_id = null where wa_user_id = 'UG.ao';
select is(private.weekly_enqueue('2026-03-16 08:00+03'), 0, 'the owner is not connected: not queued, although a staff number is');
update private.wa_onboarding set state = 'active', business_id = tests.id('biz_a'), profile_id = tests.id('a_owner') where wa_user_id = 'UG.ao';
insert into public.consents (business_id, profile_id, kind, version) values (tests.id('biz_b'), tests.id('b_owner'), 'wa_templates', 'v2');
select is(private.weekly_enqueue('2026-03-16 08:00+03'), 2, 'connected and opted in again: both shops');

-- ================================================================ table constraints
select throws_ok($$ insert into public.weekly_summaries (business_id, week_start) values (tests.id('biz_a'), '2026-03-03') $$,
  '23514', null, 'a week starts on a Monday');
select throws_ok($$ insert into public.weekly_summaries (business_id, week_start) values (tests.id('biz_a'), '2026-03-02') $$,
  '23505', null, 'one row per shop and week');
select throws_ok($$ insert into public.weekly_summaries (business_id, week_start, status) values (tests.id('biz_a'), '2026-02-02', 'skipped') $$,
  '23514', null, 'a skipped row has a reason');
select throws_ok($$ insert into public.weekly_summaries (business_id, week_start, status) values (tests.id('biz_a'), '2026-02-02', 'failed') $$,
  '23514', null, 'a failed row has a code');
select throws_ok($$ insert into public.weekly_summaries (business_id, week_start, status) values (tests.id('biz_a'), '2026-02-02', 'sent') $$,
  '23514', null, 'a sent row has its figures');

-- ================================================================ RLS matrix (owner / staff / accountant / viewer)
select tests.matrix('weekly_summaries', 'select', 'A', 'YNYN', $$select 1 from public.weekly_summaries where business_id = {biz}$$);
select tests.matrix('weekly_summaries', 'select', 'B', 'NNNN', $$select 1 from public.weekly_summaries where business_id = {biz}$$);
select tests.matrix('weekly_summaries', 'insert', 'A', 'NNNN', $$insert into public.weekly_summaries (business_id, week_start) values ({biz}, '2026-01-05')$$);
select tests.matrix('weekly_summaries', 'insert', 'B', 'NNNN', $$insert into public.weekly_summaries (business_id, week_start) values ({biz}, '2026-01-05')$$);
select tests.matrix('weekly_summaries', 'update', 'A', 'NNNN', $$update public.weekly_summaries set created_at = now() where business_id = {biz}$$);
select tests.matrix('weekly_summaries', 'update', 'B', 'NNNN', $$update public.weekly_summaries set created_at = now() where business_id = {biz}$$);
select tests.matrix('weekly_summaries', 'delete', 'A', 'NNNN', $$delete from public.weekly_summaries where business_id = {biz}$$);
select tests.matrix('weekly_summaries', 'delete', 'B', 'NNNN', $$delete from public.weekly_summaries where business_id = {biz}$$);
select is(tests.attempt_as('anon', 'A', $$select 1 from public.weekly_summaries$$), 'denied', 'anon reads nothing');
select is(tests.attempt_as('service', 'A', $$select 1 from public.weekly_summaries where business_id = {biz}$$), 'allowed', 'service_role reads');
select is(tests.attempt_as('service', 'A', $$update public.weekly_summaries set created_at = now()$$), 'denied', 'service_role writes only through the functions');
select is(tests.attempt_as('a_owner', 'A', $$update public.businesses set weekly_summary_enabled = false where id = {biz}$$), 'denied',
  'the owner cannot flip the switch through the Data API (F13 brings its own path)');

-- ================================================================ facts (invariants 1, 3, 4)
-- Seeded for the week: A sale in 25,000 confirmed, a fee waiting, a confirmed transfer pair of 200,000.
select tests.new_txn('a', 'sale', 'in', 9007199254740993, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-02 00:00+03'); -- the first minute; above 2^53
select tests.new_txn('a', 'sale', 'in', 5, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-08 23:59+03');  -- the last minute
select tests.new_txn('a', 'sale', 'in', 70000, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-01 23:59+03');  -- the Sunday before
select tests.new_txn('a', 'sale', 'in', 70000, 'confirmed', 9000::smallint, p_occurred_at => '2026-03-09 00:00+03');  -- this Monday
select tests.new_txn('a', 'expense', 'out', 900, 'needs_review', p_occurred_at => '2026-03-09 00:00+03');
select gen_random_uuid() as g \gset
select tests.new_txn('a', 'transfer', 'out', 500, 'needs_review', p_group => :'g');
select tests.new_txn('a', 'transfer', 'in', 500, 'needs_review', p_account => tests.id('a_cash'), p_group => :'g');
select tests.new_txn('a', 'expense', 'out', 800, 'needs_review') as rej \gset
update public.transactions set status = 'rejected' where id = :'rej';
set constraints all immediate;
set constraints all deferred;
select is(public.weekly_facts(tests.id('biz_a'), '2026-03-02'), '{
    "currency": "UGX", "waiting": 2, "waiting_total": "4000",
    "sums": [{"kind": "sale", "direction": "in", "total": "9007199254765998"},
             {"kind": "transfer", "direction": "in", "total": "200000"},
             {"kind": "transfer", "direction": "out", "total": "200000"}]}'::jsonb,
  'confirmed rows of Monday to Sunday only, exact above 2^53; waiting counts a transfer pair once (3,500 + 500) and no rejected row');
select is((public.weekly_facts(tests.id('biz_b'), '2026-03-02') -> 'sums' -> 0) ->> 'total', '25000', 'B''s facts hold only B''s rows');
select is(public.weekly_facts(tests.id('biz_a'), '2026-02-23'), null, 'no summary row for that week: no facts');
select is(public.weekly_facts(tests.id('biz_a'), '2026-03-09'), '{"currency": "UGX", "waiting": 1, "waiting_total": "900", "sums": [{"kind": "sale", "direction": "in", "total": "70000"}]}'::jsonb,
  'this Monday''s rows belong to the next summary');

-- ================================================================ begin: send, stored figures, sent once
create temp table _r (k text primary key, v jsonb) on commit drop;
insert into _r values ('b1', private.weekly_begin(tests.id('biz_a'), '2026-03-02', :'fig', '2026-03-09 08:00+03'));
select is((select v from _r where k = 'b1'),
  jsonb_build_object('action', 'send', 'wa_user_id', 'UG.ao', 'figures', :'fig'::jsonb), 'begin: send, to the owner''s number');
select ok((select (r).business_id = tests.id('biz_a') and (r).category = 'utility' and (r).template_name = 'weekly_summary_v1'
                  and (r).status = 'pending' and (r).wa_user_id = 'UG.ao' from (select pg_temp.out_row('a') as r) x),
  'the outbound row carries the shop, the category and the template');
select is(private.weekly_begin(tests.id('biz_a'), '2026-03-02', '{"income": "1"}', '2026-03-09 08:01+03') -> 'figures', :'fig'::jsonb,
  'a retry gets the stored figures, not new ones');
select is(pg_temp.st('a'), 'queued', 'still queued until Meta answers');
select is(private.weekly_finish(tests.id('biz_a'), '2026-03-02', 'wamid.b24.sent1'), true, 'finish');
select is(pg_temp.st('a'), 'sent', 'queued → sent');
select ok((select (r).wa_message_id = 'wamid.b24.sent1' and (r).status = 'sent' and (r).sent_at is not null from (select pg_temp.out_row('a') as r) x),
  'the outbound row has the wamid');
select is(private.weekly_begin(tests.id('biz_a'), '2026-03-02', :'fig', '2026-03-09 08:02+03'), '{"action": "already_sent"}'::jsonb,
  'invariant 8: a rerun after sending is told already_sent');
select is(private.weekly_finish(tests.id('biz_a'), '2026-03-02', 'wamid.b24.other'), false, 'a second finish changes nothing');
select is(private.weekly_close(tests.id('biz_a'), '2026-03-02', 'failed', null, '132001'), false, 'a sent summary cannot be closed');
select throws_ok($$ select private.weekly_begin(tests.id('biz_a'), '2026-01-05', '{}', now()) $$, '22023', null, 'no row: refused');
select throws_ok($$ select private.weekly_begin(tests.id('biz_a'), '2026-03-02', null, now()) $$, '22023', null, 'no figures: refused');

-- ================================================================ begin: every reason to skip, checked at send time
-- p_undo restores the fixture; each case uses its own past week of shop B.
create function pg_temp.skips(p_week date, p_do text, p_undo text, p_now timestamptz default null) returns text language plpgsql as $$
declare v jsonb;
begin
  insert into public.weekly_summaries (business_id, week_start) values (tests.id('biz_b'), p_week);
  execute p_do;
  v := private.weekly_begin(tests.id('biz_b'), p_week, '{"income": "0"}', coalesce(p_now, (p_week + 7 + time '08:00') at time zone 'Africa/Kampala'));
  execute p_undo;
  return (v ->> 'action') || ':' || coalesce(v ->> 'reason', '-') || ' ' || pg_temp.st('b', p_week)
         || ' ' || (select count(*) from private.outbound_messages where idempotency_key = 'wk:' || tests.id('biz_b') || ':' || p_week);
end;
$$;
select is(pg_temp.skips('2026-01-05', 'select 1', 'select 1'), 'send:- queued 1', 'control: nothing in the way, so it sends');
select is(pg_temp.skips('2026-01-12', $$update public.businesses set weekly_summary_enabled = false where id = tests.id('biz_b')$$,
  $$update public.businesses set weekly_summary_enabled = true where id = tests.id('biz_b')$$), 'skip:off skipped:off 0',
  'STOP after queueing: skipped, no outbound row');
select is(pg_temp.skips('2026-01-19', $$update public.consents set revoked_at = now() where business_id = tests.id('biz_b') and kind = 'wa_templates' and revoked_at is null$$,
  $$insert into public.consents (business_id, profile_id, kind, version) values (tests.id('biz_b'), tests.id('b_owner'), 'wa_templates', 'v3')$$),
  'skip:no_opt_in skipped:no_opt_in 0', 'SEC-48: opt-in revoked after queueing: skipped');
select is(pg_temp.skips('2026-01-26', $$select private.wa_disconnect(tests.id('b_owner'))$$,
  $$update private.wa_onboarding set state = 'active', business_id = tests.id('biz_b'), profile_id = tests.id('b_owner') where wa_user_id = 'UG.bo'$$),
  'skip:no_link skipped:no_link 0', 'number disconnected after queueing: skipped');
select is(pg_temp.skips('2026-02-02', 'select 1', 'select 1', '2026-02-09 19:59+03'), 'send:- queued 1', '19:59 on Monday is not late');
select is(pg_temp.skips('2026-02-09', 'select 1', 'select 1', '2026-02-16 20:00+03'), 'skip:late skipped:late 0', '20:00 on Monday is late');
select is(private.weekly_begin(tests.id('biz_b'), '2026-02-09', '{}', '2026-02-16 08:00+03'), '{"action": "skip", "reason": "late"}'::jsonb,
  'a skipped summary stays skipped');
-- The owner moved to another number between two attempts.
update private.wa_onboarding set state = 'new_number', business_id = null, profile_id = null where wa_user_id = 'UG.bo';
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('UG.new', 'active', tests.id('biz_b'), tests.id('b_owner'));
select is(private.weekly_begin(tests.id('biz_b'), '2026-02-02', '{}', '2026-02-09 10:00+03') ->> 'wa_user_id', 'UG.new', 'a retry goes to the owner''s new number');
select is((pg_temp.out_row('b', '2026-02-02')).wa_user_id, 'UG.new', 'and the pending outbound row follows');
delete from private.outbound_messages where wa_user_id = 'UG.new';
delete from private.wa_onboarding where wa_user_id = 'UG.new';
update private.wa_onboarding set state = 'active', business_id = tests.id('biz_b'), profile_id = tests.id('b_owner') where wa_user_id = 'UG.bo';

-- ================================================================ close
select is(private.weekly_begin(tests.id('biz_b'), '2026-03-02', '{}', '2026-03-09 08:00+03') ->> 'action', 'send', 'B begins');
select throws_ok($$ select private.weekly_close(tests.id('biz_b'), '2026-03-02', 'sent', null, null) $$, '22023', null, 'close cannot mark a summary sent');
select throws_ok($$ select private.weekly_close(tests.id('biz_b'), '2026-03-02', 'skipped', 'off', null) $$, '22023', null, 'the job may only skip as quiet');
select throws_ok($$ select private.weekly_close(tests.id('biz_b'), '2026-03-02', 'failed', null, null) $$, '22023', null, 'failed needs a code');
select is(private.weekly_close(tests.id('biz_b'), '2026-03-02', 'failed', null, '132001'), true, 'close as failed');
select is(pg_temp.st('b'), 'failed:132001', 'queued → failed with Meta''s code');
select is((select (r).status || ':' || (r).error_code from (select pg_temp.out_row('b') as r) x), 'failed:132001', 'the pending outbound row is closed too');
select is(private.weekly_begin(tests.id('biz_b'), '2026-03-02', '{}', '2026-03-09 09:00+03') ->> 'action', 'skip', 'D10: a failed summary is not tried again');
select is(private.weekly_close(tests.id('biz_b'), '2026-03-09', 'skipped', 'quiet', null), true, 'close as quiet');
select is(pg_temp.st('b', '2026-03-09'), 'skipped:quiet', 'queued → skipped');

-- ================================================================ STOP and START (invariants 1, 8, 13; SEC-26)
create function pg_temp.sw(p_biz text) returns boolean language sql as $$ select weekly_summary_enabled from public.businesses where id = tests.id('biz_' || p_biz) $$;
create function pg_temp.audits(p_biz text) returns text language sql as $$
  select coalesce(string_agg(action, ',' order by id), '-') from public.audit_log where business_id = tests.id('biz_' || p_biz) and action like 'weekly\_summary.%' $$;
select pg_temp.inb('UG.ao', 'stop1') as stop1 \gset
select pg_temp.inb('UG.ao', 'start1') as start1 \gset
select pg_temp.inb('UG.as', 'staff1') as staff1 \gset
select pg_temp.inb('UG.bo', 'bstop1') as bstop1 \gset
-- The message names A's shop; only the sender's own link may decide (SEC-26).
update private.inbound_messages set payload_redacted = jsonb_build_object('business_id', tests.id('biz_a')) where id = :'bstop1';
select is(public.weekly_set('UG.as', :'staff1', false), 'not_owner', 'a staff number cannot stop it');
select is(pg_temp.sw('a'), true, 'nothing changed');
select is(public.weekly_set('UG.bo', :'bstop1', false), 'ok', 'B''s owner stops B''s summary');
select ok(pg_temp.sw('a') and not pg_temp.sw('b'), 'SEC-26: B''s STOP changes B only');
select throws_ok(format('select public.weekly_set(%L, %L, false)', 'UG.bo', :'stop1'), '22023', null, 'another person''s message is refused');
select is(public.weekly_set('UG.ao', :'stop1', false), 'ok', 'A''s owner stops');
select is(public.weekly_set('UG.ao', :'stop1', false), 'ok', 'the same message again');
select ok(not pg_temp.sw('a') and pg_temp.audits('a') = 'weekly_summary.stopped', 'off, with one audit row');
select is(public.weekly_set('UG.ao', :'start1', true), 'ok', 'START');
select is(public.weekly_set('UG.ao', :'stop1', false), 'ok', 'a late replay of the old STOP');
select is(pg_temp.sw('a')::text || ' ' || pg_temp.audits('a'), 'true weekly_summary.stopped,weekly_summary.started', 'does not undo START');
select ok((select actor_kind = 'user' and actor_id = tests.id('a_owner') and after = jsonb_build_object('weekly_summary_enabled', false, 'inbound_id', :'stop1')
             from public.audit_log where business_id = tests.id('biz_a') and action = 'weekly_summary.stopped'), 'invariant 13: the owner is the actor');
select is((select count(*)::int from public.consents where profile_id = tests.id('a_owner') and kind = 'wa_templates' and revoked_at is null), 1,
  'D1: STOP leaves the opt-in alone');

select * from finish();
rollback;
