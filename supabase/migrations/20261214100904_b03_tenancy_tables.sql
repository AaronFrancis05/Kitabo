-- B03 · migration 2 of 2: businesses, profiles, memberships, consents, audit_log + RLS.
-- Plan: plans/B03-schema-1-rls.md. Specs: domain.md §2, §15, §16.10; SEC-13, SEC-18, SEC-20, SEC-27, SEC-29.
-- Creation of businesses, profiles and the owner membership is a system path (service role, B19):
-- authenticated users get no INSERT on those.

-- ---------------------------------------------------------------- shared trigger functions
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

-- ---------------------------------------------------------------- businesses (the tenant)
create table public.businesses (
  id                      uuid primary key default gen_random_uuid(),
  name                    text check (char_length(btrim(name)) between 1 and 80), -- null until onboarding names it (flows §8)
  timezone                text not null default 'Africa/Kampala' check (timezone <> ''),
  fiscal_year_start_month smallint not null default 7 check (fiscal_year_start_month between 1 and 12),
  base_currency           char(3) not null default 'UGX' check (base_currency ~ '^[A-Z]{3}$'),
  country_pack            text not null default 'ug' check (country_pack ~ '^[a-z]{2}$'),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create trigger businesses_set_updated_at before update on public.businesses
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- profiles (1:1 with auth.users)
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  phone_hash   text not null unique check (phone_hash <> ''),                -- HMAC, computed by the API (SEC-14)
  phone_masked text not null check (phone_masked ~ '^[0-9]{4}X+[0-9]{3}$'),  -- 2567XXXXX123; never a raw phone
  locale       text not null default 'en' check (locale in ('en', 'lg')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- memberships
create table public.memberships (
  business_id uuid not null references public.businesses (id) on delete cascade,
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  role        public.member_role not null,
  created_at  timestamptz not null default now(),
  primary key (business_id, profile_id)
);
-- Exactly one owner per business (domain.md §2).
create unique index memberships_one_owner on public.memberships (business_id) where role = 'owner';
create index memberships_profile_id on public.memberships (profile_id);

-- ---------------------------------------------------------------- is_member (SEC-13, SEC-29)
-- The user comes only from the JWT, never from an argument.
create function private.is_member(p_business_id uuid, p_roles public.member_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.memberships m
     where m.business_id = p_business_id
       and m.profile_id = private.jwt_sub()
       and m.role = any (p_roles)
  )
$$;

-- ---------------------------------------------------------------- consents
create table public.consents (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  kind        public.consent_kind not null,
  version     text not null check (version <> ''),
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz check (revoked_at >= granted_at)
);
create unique index consents_one_active on public.consents (business_id, profile_id, kind, version)
  where revoked_at is null;
create index consents_business_id on public.consents (business_id);
create index consents_profile_id on public.consents (profile_id);

-- A consent is evidence: the only change allowed is revoking it, once, at the database's clock.
create function private.consents_revoke_once()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.revoked_at is not null then
    raise exception 'consent % is already revoked', old.id using errcode = '42501';
  end if;
  if new.revoked_at is null then
    raise exception 'a consent update may only revoke it' using errcode = '42501';
  end if;
  new.revoked_at := pg_catalog.now();
  return new;
end;
$$;
create trigger consents_revoke_once before update on public.consents
  for each row execute function private.consents_revoke_once();

-- ---------------------------------------------------------------- audit_log (SEC-20, SEC-27)
create table public.audit_log (
  id          bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id), -- no cascade: deletion policy is B29's
  actor_id    uuid,
  actor_kind  text not null check (actor_kind in ('user', 'system', 'admin')),
  action      text not null check (action ~ '^[a-z_]+(\.[a-z_]+)+$'),  -- e.g. business.created
  entity      text not null check (entity <> ''),
  entity_id   text,
  before      jsonb,  -- already redacted by the caller (SEC-14, B06)
  after       jsonb,
  at          timestamptz not null default now(),
  check ((actor_kind = 'system') = (actor_id is null))
);
create index audit_log_business_at on public.audit_log (business_id, at desc);

-- Append-only even for the table owner and the service role (belt to the REVOKEs below).
create function private.audit_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only (SEC-27)' using errcode = '42501';
end;
$$;
create trigger audit_log_no_update_delete before update or delete on public.audit_log
  for each row execute function private.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function private.audit_log_immutable();

-- The only way in. A user is recorded as themselves and must be a writing member of the business;
-- a service-role call (system path) is recorded as 'system'. Anyone else is refused.
create function private.audit_write(
  p_business_id uuid,
  p_action      text,
  p_entity      text,
  p_entity_id   text,
  p_before      jsonb,
  p_after       jsonb
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := private.jwt_sub();
  v_kind text;
  v_id   bigint;
begin
  if v_uid is not null then
    if not private.is_member(p_business_id, array['owner', 'staff', 'accountant']::public.member_role[]) then
      raise exception 'not allowed to write the audit log of this business' using errcode = '42501';
    end if;
    v_kind := 'user';
  elsif private.jwt_role() = 'service_role' then
    v_kind := 'system';
  else
    raise exception 'audit_write needs a user or the service role' using errcode = '42501';
  end if;

  insert into public.audit_log (business_id, actor_id, actor_kind, action, entity, entity_id, before, after)
  values (p_business_id, v_uid, v_kind, p_action, p_entity, p_entity_id, p_before, p_after)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- function grants, then owners (V57: grants first)
revoke execute on function private.is_member(uuid, public.member_role[]) from public, anon;
revoke execute on function private.audit_write(uuid, text, text, text, jsonb, jsonb) from public, anon;
revoke execute on function private.set_updated_at(), private.consents_revoke_once(), private.audit_log_immutable()
  from public, anon, authenticated;
grant execute on function private.is_member(uuid, public.member_role[]) to authenticated, service_role;
grant execute on function private.audit_write(uuid, text, text, text, jsonb, jsonb) to authenticated, service_role;

-- What the definer owner needs, and no more.
grant usage on schema public to kitabo_definer;
grant select on public.memberships to kitabo_definer;
grant insert on public.audit_log to kitabo_definer;
grant select (id) on public.audit_log to kitabo_definer; -- INSERT … RETURNING id needs SELECT on id

grant create on schema private to kitabo_definer;
alter function private.is_member(uuid, public.member_role[]) owner to kitabo_definer;
alter function private.audit_write(uuid, text, text, text, jsonb, jsonb) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;

-- ---------------------------------------------------------------- table grants
-- Supabase's defaults grant everything to anon and authenticated; start from nothing.
revoke all on public.businesses, public.profiles, public.memberships, public.consents, public.audit_log
  from anon, authenticated;
-- audit_log: no UPDATE, DELETE or TRUNCATE for any role (SEC-27); inserts only via audit_write().
revoke all on public.audit_log from service_role;
grant select on public.audit_log to authenticated, service_role;

grant select on public.businesses to authenticated;
grant update (name) on public.businesses to authenticated;

grant select on public.profiles to authenticated;
grant update (locale) on public.profiles to authenticated;

grant select, insert, delete on public.memberships to authenticated;
grant update (role) on public.memberships to authenticated;

grant select on public.consents to authenticated;
grant insert (business_id, profile_id, kind, version) on public.consents to authenticated;
grant update (revoked_at) on public.consents to authenticated;

-- ---------------------------------------------------------------- RLS + policies (domain.md §2)
alter table public.businesses  enable row level security;
alter table public.profiles    enable row level security;
alter table public.memberships enable row level security;
alter table public.consents    enable row level security;
alter table public.audit_log   enable row level security;

-- businesses: every member reads; the owner renames.
create policy businesses_select on public.businesses for select to authenticated
  using (private.is_member(id, '{owner,staff,accountant,sacco_viewer}'));
create policy businesses_update on public.businesses for update to authenticated
  using (private.is_member(id, '{owner}'))
  with check (private.is_member(id, '{owner}'));

-- profiles: yourself, plus the owner sees the profiles of the people in their business.
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.memberships m
       where m.profile_id = profiles.id
         and private.is_member(m.business_id, '{owner}')
    )
  );
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- memberships: your own rows; the owner manages the rest, but never an owner row (SEC-18).
create policy memberships_select on public.memberships for select to authenticated
  using (profile_id = (select auth.uid()) or private.is_member(business_id, '{owner}'));
create policy memberships_insert on public.memberships for insert to authenticated
  with check (role <> 'owner' and private.is_member(business_id, '{owner}'));
create policy memberships_update on public.memberships for update to authenticated
  using (role <> 'owner' and private.is_member(business_id, '{owner}'))
  with check (role <> 'owner' and private.is_member(business_id, '{owner}'));
create policy memberships_delete on public.memberships for delete to authenticated
  using (role <> 'owner' and private.is_member(business_id, '{owner}'));

-- consents: members give and revoke their own; the owner sees all of the business's.
create policy consents_select on public.consents for select to authenticated
  using (
    (profile_id = (select auth.uid()) and private.is_member(business_id, '{owner,staff,accountant,sacco_viewer}'))
    or private.is_member(business_id, '{owner}')
  );
create policy consents_insert on public.consents for insert to authenticated
  with check (
    profile_id = (select auth.uid())
    and private.is_member(business_id, '{owner,staff,accountant,sacco_viewer}')
  );
create policy consents_update on public.consents for update to authenticated
  using (profile_id = (select auth.uid()) and private.is_member(business_id, '{owner,staff,accountant,sacco_viewer}'))
  with check (profile_id = (select auth.uid()) and private.is_member(business_id, '{owner,staff,accountant,sacco_viewer}'));

-- audit_log: owner and accountant read; nobody writes directly.
create policy audit_log_select on public.audit_log for select to authenticated
  using (private.is_member(business_id, '{owner,accountant}'));
