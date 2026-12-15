-- B08 · ai_usage: deny-all for the 4 roles × select/insert/update/delete/record × own (A) and
-- other (B) tenant (invariant 1, D1); append-only even for the service role (invariant 13);
-- writes and cap sums only through the definer functions, service_role only (D2, SEC-05).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(60);

-- Rows exist in both tenants, so an allowed read or write would touch one.
insert into public.ai_usage (business_id, purpose, attempt, model_requested, prompt_version, extractor_version, outcome, latency_ms, cost_micro_usd, created_at)
values (tests.id('biz_a'), '_fixture', 1, 'claude-haiku-5-5', '_fixture@1', 'fixture@1', 'ok', 10, 100, now()),
       (tests.id('biz_b'), '_fixture', 1, 'claude-haiku-5-5', '_fixture@1', 'fixture@1', 'ok', 10, 250, now()),
       (tests.id('biz_a'), '_fixture', 1, 'claude-haiku-5-5', '_fixture@1', 'fixture@1', 'ok', 10, 1000, now() - interval '2 days');

--                   table       op        tenant owner/staff/accountant/viewer
select tests.matrix('ai_usage', 'select', 'A', 'NNNN', $$select 1 from public.ai_usage where business_id = {biz}$$);
select tests.matrix('ai_usage', 'select', 'B', 'NNNN', $$select 1 from public.ai_usage where business_id = {biz}$$);
select tests.matrix('ai_usage', 'insert', 'A', 'NNNN', $$insert into public.ai_usage (business_id, purpose, attempt, model_requested, prompt_version, extractor_version, outcome, latency_ms, cost_micro_usd) values ({biz}, '_fixture', 1, 'm', '_fixture@1', 'x', 'ok', 0, 0)$$);
select tests.matrix('ai_usage', 'insert', 'B', 'NNNN', $$insert into public.ai_usage (business_id, purpose, attempt, model_requested, prompt_version, extractor_version, outcome, latency_ms, cost_micro_usd) values ({biz}, '_fixture', 1, 'm', '_fixture@1', 'x', 'ok', 0, 0)$$);
select tests.matrix('ai_usage', 'update', 'A', 'NNNN', $$update public.ai_usage set cost_micro_usd = 0 where business_id = {biz}$$);
select tests.matrix('ai_usage', 'update', 'B', 'NNNN', $$update public.ai_usage set cost_micro_usd = 0 where business_id = {biz}$$);
select tests.matrix('ai_usage', 'delete', 'A', 'NNNN', $$delete from public.ai_usage where business_id = {biz}$$);
select tests.matrix('ai_usage', 'delete', 'B', 'NNNN', $$delete from public.ai_usage where business_id = {biz}$$);
select tests.matrix('ai_usage', 'record', 'A', 'NNNN', $$select public.ai_usage_record(jsonb_build_object('business_id', {biz}, 'purpose', '_fixture', 'attempt', 1, 'model_requested', 'm', 'prompt_version', '_fixture@1', 'extractor_version', 'x', 'outcome', 'ok', 'latency_ms', 0, 'cost_micro_usd', '0'))$$);
select tests.matrix('ai_usage', 'spend',  'B', 'NNNN', $$select * from public.ai_spend_today({biz}, now() - interval '1 day')$$);

-- The service role can't touch the table directly either: only the functions (append-only).
select is(tests.attempt_as('service', 'A', $$select 1 from public.ai_usage$$), 'denied', 'the service role cannot read ai_usage directly');
select is(tests.attempt_as('service', 'A', $$insert into public.ai_usage (business_id, purpose, attempt, model_requested, prompt_version, extractor_version, outcome, latency_ms, cost_micro_usd) values ({biz}, '_fixture', 1, 'm', '_fixture@1', 'x', 'ok', 0, 0)$$),
          'denied', 'the service role cannot insert directly');
select is(tests.attempt_as('service', 'A', $$update public.ai_usage set cost_micro_usd = 0$$), 'denied', 'the service role cannot update ai_usage');
select is(tests.attempt_as('service', 'A', $$delete from public.ai_usage$$), 'denied', 'the service role cannot delete from ai_usage');

-- Fence.
select ok((select relrowsecurity from pg_class where oid = 'public.ai_usage'::regclass), 'ai_usage has RLS on');
select results_eq($$ select polname::text collate "C", polpermissive, pg_get_expr(polqual, polrelid) collate "C", pg_get_expr(polwithcheck, polrelid) collate "C" from pg_policy where polrelid = 'public.ai_usage'::regclass $$,
  $$ values ('ai_usage_no_user_access'::text collate "C", false, 'false'::text collate "C", 'false'::text collate "C") $$, 'ai_usage has one restrictive deny-all policy and nothing else');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) p(priv)
   where has_table_privilege(r.role, 'public.ai_usage', p.priv)
), 'anon, authenticated and service_role have no table privilege on ai_usage');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'private.ai_usage_record(jsonb)'::regprocedure),
  'private.ai_usage_record is SECURITY DEFINER with search_path = ''''');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'private.ai_spend_today(uuid,timestamptz)'::regprocedure),
  'private.ai_spend_today is SECURITY DEFINER with search_path = ''''');
select ok((select bool_and(pg_get_userbyid(proowner)::text = 'kitabo_definer') from pg_proc
            where oid in ('private.ai_usage_record(jsonb)'::regprocedure, 'private.ai_spend_today(uuid,timestamptz)'::regprocedure)),
  'both definer functions are owned by kitabo_definer');
select ok((select bool_and(not prosecdef and proconfig @> array['search_path=""']) from pg_proc
            where oid in ('public.ai_usage_record(jsonb)'::regprocedure, 'public.ai_spend_today(uuid,timestamptz)'::regprocedure)),
  'both public wrappers are SECURITY INVOKER with search_path = ''''');
select ok(not exists (
  select 1 from (values ('anon'), ('authenticated')) r(role),
                (values ('public.ai_usage_record(jsonb)'), ('public.ai_spend_today(uuid,timestamptz)'),
                        ('private.ai_usage_record(jsonb)'), ('private.ai_spend_today(uuid,timestamptz)')) f(fn)
   where has_function_privilege(r.role, f.fn, 'execute')
), 'anon and authenticated cannot execute any ai_usage function');
select ok(has_function_privilege('service_role', 'public.ai_usage_record(jsonb)', 'execute')
          and has_function_privilege('service_role', 'public.ai_spend_today(uuid,timestamptz)', 'execute'),
  'service_role can execute both wrappers');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.ai_usage'::regclass and confrelid = 'public.businesses'::regclass and contype = 'f'),
  'c', 'rows cascade with their business (B29 delete my data)');

-- Behaviour, as the system path.
select tests.authenticate_service();
select isnt(public.ai_usage_record(jsonb_build_object(
  'business_id', tests.id('biz_a'), 'source_id', null, 'job_queue', 'ai_extract', 'job_msg_id', 7, 'purpose', '_fixture',
  'attempt', 2, 'model_requested', 'claude-sonnet-5-5', 'model_used', 'claude-sonnet-5-5', 'prompt_version', '_fixture@1',
  'extractor_version', 'fixture@1', 'input_tokens', 1000, 'output_tokens', 100, 'cache_read_input_tokens', 0,
  'cache_creation_input_tokens', 0, 'batch', false, 'stop_reason', 'end_turn', 'outcome', 'ok', 'latency_ms', 900,
  'cost_micro_usd', '9007199254740993')), null, 'the service role records an attempt (cost past 2^53 as a string)');
select results_eq(
  $$ select business_micro_usd, global_micro_usd from public.ai_spend_today(tests.id('biz_a'), now() - interval '1 hour') $$,
  $$ values ('9007199254741093'::text, '9007199254741343'::text) $$,
  'spend today: own rows since p_since only; global includes every business; older rows excluded; exact past 2^53'
);
select throws_ok($$ select public.ai_usage_record(jsonb_build_object('business_id', tests.id('biz_a'), 'purpose', '_fixture', 'attempt', 1, 'model_requested', 'm', 'prompt_version', '_fixture@1', 'extractor_version', 'x', 'outcome', 'ok', 'latency_ms', 0, 'cost_micro_usd', 5)) $$,
  '22023', null, 'a numeric cost (JSON would round it) is rejected');
select throws_ok($$ select public.ai_usage_record(jsonb_build_object('business_id', tests.id('biz_a'), 'purpose', '_fixture', 'attempt', 1, 'model_requested', 'm', 'prompt_version', '_fixture@1', 'extractor_version', 'x', 'outcome', 'ok', 'latency_ms', 0, 'cost_micro_usd', '-1')) $$,
  '22023', null, 'a negative cost is rejected');
select throws_ok($$ select public.ai_usage_record(jsonb_build_object('business_id', tests.id('biz_a'), 'purpose', '_fixture', 'attempt', 1, 'model_requested', 'm', 'prompt_version', '_fixture@1', 'extractor_version', 'x', 'outcome', 'bogus', 'latency_ms', 0, 'cost_micro_usd', '1')) $$,
  '23514', null, 'a bad outcome is rejected by the check constraint');
reset role;

select throws_ok($$ insert into public.ai_usage (business_id, purpose, attempt, model_requested, prompt_version, extractor_version, outcome, latency_ms, cost_micro_usd) values (tests.id('biz_a'), '_fixture', 1, 'm', '_fixture@1', 'x', 'ok', 0, -1) $$,
  '23514', null, 'the check constraint rejects a negative cost even for the table owner');

select * from finish();
rollback;
