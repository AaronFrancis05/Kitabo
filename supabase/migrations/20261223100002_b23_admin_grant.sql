-- B23 step 9 · The audit trail for `admin:grant` (plan D2/D3, invariant 13, SEC-27).
-- audit_log.business_id is required and an admin grant belongs to no business, so the grant is
-- recorded once per business the target belongs to (the user's choice, s88; as the sign-in redeem
-- does). A user with no membership can't be granted: the function raises and the script stops
-- before Auth is touched. actor_kind 'system': the script runs with the secret key, no signed-in actor.

create function private.admin_grant_audit(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if p_user_id is null then
    raise exception 'admin_grant_audit: user id required' using errcode = '22004';
  end if;
  insert into public.audit_log (business_id, actor_id, actor_kind, action, entity, entity_id, before, after)
  select m.business_id, null, 'system', 'auth.admin_grant', 'auth_user', p_user_id::text, null,
         pg_catalog.jsonb_build_object('app_role', 'admin')
    from public.memberships as m
   where m.profile_id = p_user_id;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'admin_grant_audit: no membership' using errcode = 'P0002';
  end if;
  return v_rows;
end;
$$;

create function public.admin_grant_audit(p_user_id uuid)
returns integer language sql security invoker set search_path = ''
as $$ select private.admin_grant_audit(p_user_id); $$;

-- ---------------------------------------------------------------- grants, then owner (V57)
revoke execute on function private.admin_grant_audit(uuid), public.admin_grant_audit(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.admin_grant_audit(uuid), public.admin_grant_audit(uuid) to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly
alter function private.admin_grant_audit(uuid) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
