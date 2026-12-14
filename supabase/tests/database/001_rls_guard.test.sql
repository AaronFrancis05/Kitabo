-- SEC-25 guard: no table in `public` may have row-level security disabled.
-- Runs on every PR, so the first table added without RLS fails CI.
begin;
create extension if not exists pgtap with schema extensions;

select plan(1);

select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and not c.relrowsecurity $$,
  'every public table has RLS enabled (SEC-25)'
);

-- Informational only: tables that also FORCE RLS on their owner.
select diag('public tables with FORCE ROW LEVEL SECURITY: ' || coalesce(string_agg(c.relname, ', '), 'none'))
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relkind in ('r', 'p')
   and c.relforcerowsecurity;

select * from finish();
rollback;
