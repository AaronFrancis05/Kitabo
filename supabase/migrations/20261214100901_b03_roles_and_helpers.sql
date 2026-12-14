-- B03 · migration 1 of 2: types, the definer role, the private schema, default privileges.
-- Plan: plans/B03-schema-1-rls.md. Decisions: ADR-0004 §4. Facts: V27, V55, V57.

-- Roles and consent kinds are enums, so a typo in a policy fails here, not silently at runtime.
create type public.member_role as enum ('owner', 'staff', 'accountant', 'sacco_viewer');
create type public.consent_kind as enum ('terms', 'privacy', 'ai_processing', 'share_lender');

-- Owner of every SECURITY DEFINER function (SEC-29): cannot log in, bypasses RLS so
-- is_member() can read memberships without recursing into memberships' own policies (V57).
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'kitabo_definer') then
    create role kitabo_definer nologin bypassrls;
  end if;
end
$$;
-- postgres may SET ROLE to it (needed for ALTER ... OWNER) but does not inherit its rights.
grant kitabo_definer to postgres with set true, inherit false;

-- Definer functions never live in an exposed schema (V55). PostgREST exposes only `public`.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role, kitabo_definer;

-- New functions get no EXECUTE by default; each one is granted explicitly (ADR-0004 §4, V27).
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;

-- The JWT subject, read exactly as auth.uid() reads it. Definer functions use this because
-- kitabo_definer has no USAGE on schema auth, and postgres can't grant it (no grant option).
create function private.jwt_sub()
returns uuid
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), ''),
    (nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

-- The JWT role claim, read exactly as auth.role() reads it.
create function private.jwt_role()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
    (nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

revoke execute on function private.jwt_sub(), private.jwt_role() from public, anon, authenticated;
grant execute on function private.jwt_sub(), private.jwt_role() to kitabo_definer;
