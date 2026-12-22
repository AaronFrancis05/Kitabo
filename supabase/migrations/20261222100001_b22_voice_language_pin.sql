-- B22 step 11a · pin a voice note's language on its first read (plans/B22-voice-notes.md; ADR-0021 D1;
-- invariants 1, 8). Additive only: one nullable column, one new function, one function replaced.
--
-- Found live (s82): a Sunbird call timed out, the owner typed "voice english" seconds later, and the retry
-- read the contact's language again, so a Luganda clip was sent as English. The language now belongs to the
-- note from its first read: every retry sends what the first attempt sent.

alter table private.wa_source_links
  add column voice_language text check (voice_language in ('lug', 'eng'));
comment on column private.wa_source_links.voice_language is
  'The language this voice note is read in, pinned on its first read (B22 s82). Null: never read.';

-- ---------------------------------------------------------------- definer helpers (private tables)

-- Pins p_language on the note's link unless one is already pinned, and returns the pinned one. Safe to
-- repeat (invariant 8): the first value wins. The source id comes from the job row (SEC-26). Null when the
-- note has no link, which the job never reads as voice anyway.
create function private.wa_voice_language_pin(p_source_id uuid, p_language text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_language text;
begin
  if p_source_id is null or p_language is null or p_language not in ('lug', 'eng') then
    raise exception 'wa_voice_language_pin: a source and a known language are required' using errcode = '22023';
  end if;
  update private.wa_source_links as l
     set voice_language = coalesce(l.voice_language, p_language)
   where l.source_id = p_source_id
  returning l.voice_language into v_language;
  return v_language;
end;
$$;

-- As in 20261221100001, plus one change: reopening a note that was never read clears its pin, so the
-- owner's answer is the language it is read in. A note being read ('extracting') is still not reopened.
-- Only the owner may replace it, so this runs as kitabo_definer (postgres may SET ROLE to it, B03), with
-- CREATE on private for as long as the migration needs it. Owner, grants and search_path stay as they were.
grant create on schema private to kitabo_definer;
set role kitabo_definer;
create or replace function private.wa_voice_language_set(p_wa_user_id text, p_language text)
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
       set waiting_for = null, finished_at = null, summary_claim = null, summarized_at = null, voice_language = null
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
reset role;

-- ---------------------------------------------------------------- wrapper and grants

create function public.wa_voice_language_pin(p_source_id uuid, p_language text)
returns text language sql security invoker set search_path = ''
as $$ select private.wa_voice_language_pin(p_source_id, p_language); $$;

revoke execute on function
  private.wa_voice_language_pin(uuid, text),
  public.wa_voice_language_pin(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function
  private.wa_voice_language_pin(uuid, text),
  public.wa_voice_language_pin(uuid, text)
  to service_role;

alter function private.wa_voice_language_pin(uuid, text) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
