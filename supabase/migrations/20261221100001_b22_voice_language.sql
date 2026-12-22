-- B22 · the language a contact speaks in voice notes (plans/B22-voice-notes.md D1; ADR-0021; ADR-0018;
-- SEC-26; invariants 1, 8). Additive only: one nullable column, one wider CHECK, two functions.
--
-- A note that arrives before the contact has answered the language question waits: its link is finished
-- as 'voice_language' and marked summarised (the question was the reply). Saving the answer reopens it.

alter table private.wa_contacts
  add column voice_language text check (voice_language in ('lug', 'eng')); -- ISO 639-3, as Sunbird takes it (V100)
comment on column private.wa_contacts.voice_language is
  'The language of this contact''s voice notes, asked once (B22 D1). Null: not asked or not answered.';

alter table private.wa_source_links drop constraint wa_source_links_waiting_for_check;
alter table private.wa_source_links add constraint wa_source_links_waiting_for_check
  check (waiting_for in ('image_model', 'voice_model', 'voice_language'));

-- ---------------------------------------------------------------- definer helpers (private tables)

create function private.wa_voice_language(p_wa_user_id text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.voice_language from private.wa_contacts as c where c.wa_user_id = p_wa_user_id;
$$;

-- Saves the contact's language and reopens their voice notes that were never read, oldest first, so the
-- caller can queue each one. One transaction. Safe to repeat: a note still 'stored' is returned again, so
-- a crash before queueing loses nothing (invariant 8); the extract job's stored → extracting move lets
-- only one read win. It takes no business id: that comes from the links, and must still be the business
-- this contact uploads to (SEC-26), so nothing is read for a contact who has since left it.
create function private.wa_voice_language_set(p_wa_user_id text, p_language text)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sources uuid[];
begin
  if p_wa_user_id is null or p_language is null or p_language not in ('lug', 'eng') then
    raise exception 'wa_voice_language_set: a contact and a known language are required' using errcode = '22023';
  end if;
  update private.wa_contacts as c set voice_language = p_language where c.wa_user_id = p_wa_user_id;
  if not found then
    raise exception 'wa_voice_language_set: unknown contact' using errcode = 'P0002';
  end if;
  with reopened as (
    update private.wa_source_links as l
       set waiting_for = null, finished_at = null, summary_claim = null, summarized_at = null
      from public.sources as s
     where l.wa_user_id = p_wa_user_id
       and l.business_id = private.wa_upload_business(p_wa_user_id)
       and s.id = l.source_id and s.business_id = l.business_id
       and s.kind = 'voice_note' and s.status = 'stored'
    returning l.source_id, l.created_at
  )
  select coalesce(pg_catalog.array_agg(r.source_id order by r.created_at, r.source_id), '{}'::uuid[])
    into v_sources from reopened as r;
  return v_sources;
end;
$$;

-- ---------------------------------------------------------------- wrappers and grants

create function public.wa_voice_language(p_wa_user_id text)
returns text language sql stable security invoker set search_path = ''
as $$ select private.wa_voice_language(p_wa_user_id); $$;

create function public.wa_voice_language_set(p_wa_user_id text, p_language text)
returns uuid[] language sql security invoker set search_path = ''
as $$ select private.wa_voice_language_set(p_wa_user_id, p_language); $$;

revoke execute on function
  private.wa_voice_language(text),
  private.wa_voice_language_set(text, text),
  public.wa_voice_language(text),
  public.wa_voice_language_set(text, text)
  from public, anon, authenticated, service_role;
grant execute on function
  private.wa_voice_language(text),
  private.wa_voice_language_set(text, text),
  public.wa_voice_language(text),
  public.wa_voice_language_set(text, text)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B21)
alter function private.wa_voice_language(text) owner to kitabo_definer;
alter function private.wa_voice_language_set(text, text) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
