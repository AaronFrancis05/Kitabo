-- B03 · migration 3: close advisor lints 0028/0029 on the hosted project.
-- `public.rls_auto_enable()` is the SECURITY DEFINER function behind the `ensure_rls` event
-- trigger (Supabase RLS docs). It exists on the hosted project, not on the local stack, and
-- anon/authenticated could call it as /rest/v1/rpc/rls_auto_enable. Event triggers don't check
-- EXECUTE when they fire, so revoking it keeps the trigger working. Facts: V58.
do $$
begin
  if pg_catalog.to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end
$$;
