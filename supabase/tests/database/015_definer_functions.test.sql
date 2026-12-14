-- SEC-29: SECURITY DEFINER functions are fenced in. Covers every definer function in `public`
-- and `private`, so a new one added by a later feature is checked too.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prosecdef $$,
  'no SECURITY DEFINER function in the exposed public schema (V55)'
);

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
        and p.prosecdef
        and not coalesce(p.proconfig @> array['search_path=""'], false) $$,
  'every SECURITY DEFINER function sets search_path = '''''
);

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
       join pg_roles r on r.oid = p.proowner
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
        and p.prosecdef
        and r.rolcanlogin $$,
  'every SECURITY DEFINER function is owned by a role that cannot log in'
);

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
        and p.prosecdef
        and (has_function_privilege('anon', p.oid, 'execute')
             or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                         where a.grantee = 0 and a.privilege_type = 'EXECUTE')) $$,
  'no SECURITY DEFINER function is executable by anon or PUBLIC'
);

select ok(not has_schema_privilege('anon', 'private', 'usage'), 'anon has no USAGE on schema private');

select ok(
  (select rolbypassrls and not rolcanlogin from pg_roles where rolname = 'kitabo_definer'),
  'kitabo_definer bypasses RLS and cannot log in'
);

select * from finish();
rollback;
