-- audit_log: 4 roles × select/insert/update/delete/audit_write × own (A) and other (B) tenant (SEC-13),
-- append-only for every role including the service role and the table owner (SEC-27),
-- and audit_write() records the real actor (SEC-20).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
select tests.seed_two_tenants();

select plan(53);

--                     table        op             tenant  owner/staff/accountant/viewer
select tests.matrix('audit_log', 'select',      'A', 'YNYN', $$select 1 from public.audit_log where business_id = {biz}$$);
select tests.matrix('audit_log', 'select',      'B', 'NNNN', $$select 1 from public.audit_log where business_id = {biz}$$);
select tests.matrix('audit_log', 'insert',      'A', 'NNNN', $$insert into public.audit_log (business_id, actor_kind, action, entity) values ({biz}, 'system', 'forged.entry', 'x')$$);
select tests.matrix('audit_log', 'insert',      'B', 'NNNN', $$insert into public.audit_log (business_id, actor_kind, action, entity) values ({biz}, 'system', 'forged.entry', 'x')$$);
select tests.matrix('audit_log', 'update',      'A', 'NNNN', $$update public.audit_log set action = 'rewritten.entry' where business_id = {biz}$$);
select tests.matrix('audit_log', 'update',      'B', 'NNNN', $$update public.audit_log set action = 'rewritten.entry' where business_id = {biz}$$);
select tests.matrix('audit_log', 'delete',      'A', 'NNNN', $$delete from public.audit_log where business_id = {biz}$$);
select tests.matrix('audit_log', 'delete',      'B', 'NNNN', $$delete from public.audit_log where business_id = {biz}$$);
select tests.matrix('audit_log', 'audit_write', 'A', 'YYYN', $$select private.audit_write({biz}, 'member.added', 'membership', null, null, '{}'::jsonb)$$);
select tests.matrix('audit_log', 'audit_write', 'B', 'NNNN', $$select private.audit_write({biz}, 'member.added', 'membership', null, null, '{}'::jsonb)$$);

-- SEC-20: the actor is whoever is signed in; there is no argument to claim otherwise.
select tests.authenticate_as(tests.id('a_staff'));
select isnt(private.audit_write(tests.id('biz_a'), 'category.changed', 'category', 'c1', null, null), null,
            'staff writes an audit entry');
reset role;
select results_eq($$select actor_id, actor_kind from public.audit_log where action = 'category.changed'$$,
                  $$values (tests.id('a_staff'), 'user')$$,
                  'the entry records staff as the actor');

-- A system path (service role) is recorded as 'system' with no actor.
select tests.authenticate_service();
select isnt(private.audit_write(tests.id('biz_b'), 'payment.verified', 'payment', 'p1', null, null), null,
            'the service role writes an audit entry');
reset role;
select results_eq($$select actor_id, actor_kind from public.audit_log where action = 'payment.verified'$$,
                  $$values (null::uuid, 'system')$$,
                  'the entry records the system as the actor');

-- SEC-27: the service role can't bypass audit_write() or rewrite history.
select is(tests.attempt_as('service', 'A', $$insert into public.audit_log (business_id, actor_kind, action, entity) values ({biz}, 'system', 'forged.entry', 'x')$$),
          'denied', 'the service role cannot insert directly');
select is(tests.attempt_as('service', 'A', $$update public.audit_log set action = 'rewritten.entry'$$),
          'denied', 'the service role cannot update audit_log');
select is(tests.attempt_as('service', 'A', $$delete from public.audit_log$$),
          'denied', 'the service role cannot delete from audit_log');

-- SEC-27: not even the table owner (postgres) can rewrite it; the trigger refuses.
select throws_ok($$update public.audit_log set action = 'rewritten.entry'$$, '42501', null, 'the table owner cannot update audit_log');
select throws_ok($$delete from public.audit_log$$, '42501', null, 'the table owner cannot delete from audit_log');
select throws_ok($$truncate public.audit_log$$, '42501', null, 'the table owner cannot truncate audit_log');

-- Signed-out visitors can neither read nor write; members can't truncate.
select is(tests.attempt_as('anon', 'A', $$select private.audit_write({biz}, 'forged.entry', 'x', null, null, null)$$),
          'denied', 'anon cannot call audit_write');
select is(tests.attempt_as('anon', 'A', $$select 1 from public.audit_log$$), 'denied', 'anon cannot read audit_log');
select is(tests.attempt_as('a_owner', 'A', $$truncate public.audit_log$$), 'denied', 'the owner cannot truncate audit_log');

select * from finish();
rollback;
