-- B20 · files held during setup are read when setup ends (user decision, s58).
-- B19 parks media sent before first_upload and tells the owner "I'll read your file once setup is
-- finished". B20's ingest path reads a parked row when wa.ingest runs it again; this function lists the
-- contact's parked rows so the handler can queue them when the bank answer reaches first_upload.
-- Only for a contact who can upload (first_upload/active): a held file of someone still mid-setup, or
-- who never agreed, is never listed (SEC-03 keeps dropping those). Ids only; no payload leaves here.
-- No table changes.

create function private.wa_inbound_parked(p_wa_user_id text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(i.id order by i.received_at, i.id), '{}'::uuid[])
    from private.inbound_messages as i
   where i.wa_user_id = p_wa_user_id
     and i.status = 'parked'
     and private.wa_upload_business(p_wa_user_id) is not null;
$$;

create function public.wa_inbound_parked(p_wa_user_id text)
returns uuid[] language sql stable security invoker set search_path = ''
as $$ select private.wa_inbound_parked(p_wa_user_id); $$;

revoke execute on function
  private.wa_inbound_parked(text),
  public.wa_inbound_parked(text)
  from public, anon, authenticated, service_role;
grant execute on function
  private.wa_inbound_parked(text),
  public.wa_inbound_parked(text)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B19)
alter function private.wa_inbound_parked(text) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
