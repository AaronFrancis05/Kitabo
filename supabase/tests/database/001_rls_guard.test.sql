-- SEC-25 guard: every table in `public` has RLS on, has at least one policy, and (apart from the
-- tenant and person tables) carries `business_id uuid not null` (invariant 1).
-- Runs on every PR, so the first table added without these fails CI.
begin;
create extension if not exists pgtap with schema extensions;

select plan(3);

select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and not c.relrowsecurity $$,
  'every public table has RLS enabled (SEC-25)'
);

-- RLS on with no policy silently denies everything, which usually means a forgotten policy.
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid) $$,
  'every public table has at least one RLS policy (SEC-25)'
);

-- businesses is the tenant itself; profiles is a person, who may belong to several businesses.
select is_empty(
  $$ select c.relname::text
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and c.relname not in ('businesses', 'profiles')
        and not exists (
          select 1 from pg_attribute a
           where a.attrelid = c.oid
             and a.attname = 'business_id'
             and a.atttypid = 'uuid'::regtype
             and a.attnotnull
             and not a.attisdropped) $$,
  'every public table except businesses and profiles has business_id uuid not null (invariant 1)'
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
