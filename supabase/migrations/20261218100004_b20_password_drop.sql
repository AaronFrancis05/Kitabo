-- B20 · the password answer leaves no trace (plans/B20-media-pipeline.md D2, invariant 12).
-- B18 stores an inbound text's body in payload_redacted for B19/B20 to read. When that text is the
-- answer to "please send the password", the ingest job reads it into memory once and then drops it
-- here, before it tries the password or replies, the same way a decline drops bodies (B19).
-- Only text rows: a media row's id is what the upload path needs. Returns true when this call dropped
-- it, false when it was already dropped or is not a text row. No table changes.

create function private.wa_inbound_drop_body(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.inbound_messages as i
     set payload_redacted = pg_catalog.jsonb_build_object('type', i.type, 'dropped', true)
   where i.id = p_id
     and i.type = 'text'
     and coalesce(i.payload_redacted ->> 'dropped', '') <> 'true';
  return found;
end;
$$;

create function public.wa_inbound_drop_body(p_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select private.wa_inbound_drop_body(p_id); $$;

revoke execute on function
  private.wa_inbound_drop_body(uuid),
  public.wa_inbound_drop_body(uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  private.wa_inbound_drop_body(uuid),
  public.wa_inbound_drop_body(uuid)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B19)
alter function private.wa_inbound_drop_body(uuid) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
