-- B22 · voice language: asked once per contact, and the answer reopens only that contact's unread voice
-- notes (plans/B22-voice-notes.md D1; ADR-0021; SEC-25, SEC-26; invariants 1, 8).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(32);

-- ---------------------------------------------------------------- fence
create temp table _fns (sig text) on commit drop;
insert into _fns values ('wa_voice_language(text)'), ('wa_voice_language_set(text, text)');
select ok(not exists (select 1 from _fns, (values ('anon'), ('authenticated')) r(role), (values ('public.'), ('private.')) s(sch)
                       where has_function_privilege(r.role, s.sch || sig, 'execute')),
  'anon and authenticated cannot execute either function');
select ok(not exists (select 1 from _fns where not has_function_privilege('service_role', 'public.' || sig, 'execute')),
  'service_role can execute both wrappers');
select is((select count(*)::int from pg_proc p join _fns f on p.oid = ('private.' || f.sig)::regprocedure
            where p.prosecdef and p.proowner = 'kitabo_definer'::regrole
              and coalesce('search_path=""' = any (p.proconfig), false)), 2,
  'the private functions are SECURITY DEFINER, owned by kitabo_definer, with an empty search_path');
select ok(not exists (select 1 from _fns f join pg_proc p on p.oid = ('public.' || f.sig)::regprocedure where p.prosecdef),
  'the wrappers are SECURITY INVOKER');
select ok(not exists (select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                                    (values ('select'), ('insert'), ('update')) p(priv)
                       where has_column_privilege(r.role, 'private.wa_contacts', 'voice_language', p.priv)),
  'no API role can touch the new column directly');
select is(tests.attempt_as(actor, 'a', $$ select public.wa_voice_language_set('UG.v1', 'lug') $$), 'denied',
  actor || ' cannot set a language')
  from unnest(array['anon', 'a_owner', 'a_staff', 'a_accountant', 'a_viewer']) as actor;

-- ---------------------------------------------------------------- fixtures (as the test superuser)
-- v1 uploads to A and has one link in B from before (they moved); v2 also uploads to A; vb to B;
-- vgone agreed once, then declined, so no longer uploads anywhere.
insert into private.wa_contacts (wa_user_id) values ('UG.v1'), ('UG.v2'), ('UG.vb'), ('UG.vgone');
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values
  ('UG.v1', 'active',       tests.id('biz_a'), tests.id('a_owner')),
  ('UG.v2', 'active',       tests.id('biz_a'), tests.id('a_staff')),
  ('UG.vb', 'first_upload', tests.id('biz_b'), tests.id('b_owner')),
  ('UG.vgone', 'declined',  null, null);

-- One source + message + link each. Every link is finished and summarised, as the question leaves it.
create function pg_temp.note(p_name text, p_user text, p_tenant text, p_kind public.source_kind,
                             p_status public.source_status, p_waiting text, p_age interval)
returns void language plpgsql as $$
declare
  v_biz uuid := tests.id('biz_' || p_tenant);
  v_src uuid;
  v_in  uuid;
begin
  insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
  values (v_biz, p_kind, v_biz::text || '/' || gen_random_uuid()::text || '.ogg',
          encode(sha256(convert_to(p_name, 'UTF8')), 'hex'), 'audio/ogg', 100, 'whatsapp')
  returning id into v_src;
  update public.sources set status = 'stored' where id = v_src;
  if p_status in ('extracting', 'extracted', 'failed') then
    update public.sources set status = 'extracting' where id = v_src;
  end if;
  if p_status in ('extracted', 'failed') then
    update public.sources set status = p_status where id = v_src;
  end if;
  insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
  values ('wamid.' || p_name, p_user, '1', 'audio', now(), '{}') returning id into v_in;
  insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id, waiting_for, created_at,
                                       finished_at, summary_claim, summarized_at)
  values (v_src, v_biz, v_in, p_user, p_waiting, now() - p_age, now(), gen_random_uuid(), now());
  insert into _t values (p_name, v_src);
end;
$$;
select pg_temp.note('n_new',       'UG.v1',    'a', 'voice_note',    'stored',     'voice_language', '1 minute');
select pg_temp.note('n_old',       'UG.v1',    'a', 'voice_note',    'stored',     'voice_model',    '9 days');
select pg_temp.note('n_reading',   'UG.v1',    'a', 'voice_note',    'extracting', null,             '2 minutes');
select pg_temp.note('n_done',      'UG.v1',    'a', 'voice_note',    'extracted',  null,             '3 minutes');
select pg_temp.note('n_failed',    'UG.v1',    'a', 'voice_note',    'failed',     null,             '4 minutes');
select pg_temp.note('n_photo',     'UG.v1',    'a', 'receipt_image', 'stored',     'image_model',    '5 minutes');
select pg_temp.note('n_other',     'UG.v2',    'a', 'voice_note',    'stored',     'voice_language', '1 minute');
select pg_temp.note('n_other_biz', 'UG.vb',    'b', 'voice_note',    'stored',     'voice_language', '1 minute');
select pg_temp.note('n_left_biz',  'UG.v1',    'b', 'voice_note',    'stored',     'voice_language', '1 minute');
select pg_temp.note('n_gone',      'UG.vgone', 'a', 'voice_note',    'stored',     'voice_language', '1 minute');
create temp table _before on commit drop as select * from private.wa_source_links;

select throws_ok($$ update private.wa_source_links set waiting_for = 'nonsense' $$, '23514', null,
  'waiting_for still refuses an unknown value');
select throws_ok($$ update private.wa_contacts set voice_language = 'swa' where wa_user_id = 'UG.v1' $$, '23514', null,
  'the column refuses a language Kitabo does not offer');

-- ---------------------------------------------------------------- get and set
select tests.authenticate_service();
select is(public.wa_voice_language('UG.v1'), null, 'no language before the answer');
select is(public.wa_voice_language('UG.nobody'), null, 'an unknown contact has no language');
select throws_ok($$ select public.wa_voice_language_set('UG.v1', 'swa') $$, '22023', null, 'an unknown language is refused');
select throws_ok($$ select public.wa_voice_language_set('UG.v1', null) $$, '22023', null, 'a null language is refused');
select throws_ok($$ select public.wa_voice_language_set(null, 'lug') $$, '22023', null, 'a null contact is refused');
select throws_ok($$ select public.wa_voice_language_set('UG.nobody', 'lug') $$, 'P0002', null, 'an unknown contact is refused');

select is(public.wa_voice_language_set('UG.v1', 'lug'), array[tests.id('n_old'), tests.id('n_new')],
  'the answer returns this contact''s unread voice notes, oldest first, with the ones kept since B20');
select is(public.wa_voice_language('UG.v1'), 'lug', 'the language is remembered');
select is(public.wa_voice_language('UG.v2'), null, 'another contact in the same business is still to be asked');
reset role;

select is((select count(*)::int from private.wa_source_links
            where source_id in (tests.id('n_old'), tests.id('n_new'))
              and waiting_for is null and finished_at is null and summary_claim is null and summarized_at is null), 2,
  'both links are open again, so the summary reports them');
-- Break (c) of the plan: without the contact filter, the first and third of these fail. The second holds
-- even then, because the business filter also stops it.
select ok((select l is not distinct from b from private.wa_source_links l, _before b
            where l.source_id = tests.id('n_other') and b.source_id = l.source_id), 'invariant 1: another contact''s note is untouched');
select ok((select l is not distinct from b from private.wa_source_links l, _before b
            where l.source_id = tests.id('n_other_biz') and b.source_id = l.source_id), 'invariant 1: another business''s note is untouched');
select is((select count(*)::int from (select * from private.wa_source_links except select * from _before) d), 2,
  'exactly two links changed: not a photo, nor a note being read, read or failed');
select ok((select l is not distinct from b from private.wa_source_links l, _before b
            where l.source_id = tests.id('n_left_biz') and b.source_id = l.source_id),
  'SEC-26: a note in a business the contact no longer uploads to stays closed');

-- ---------------------------------------------------------------- repeats (invariant 8)
select tests.authenticate_service();
select is(public.wa_voice_language_set('UG.v1', 'lug'), array[tests.id('n_old'), tests.id('n_new')],
  'the same answer again returns the notes still unread (a crash before queueing loses nothing)');
select ok(public.source_move(tests.id('biz_a'), tests.id('n_old'), 'stored', 'extracting', null), 'one note starts being read');
select is(public.wa_voice_language_set('UG.v1', 'eng'), array[tests.id('n_new')], 'a changed answer skips the note being read');
select is(public.wa_voice_language('UG.v1'), 'eng', 'the language can be changed');
select is(public.wa_voice_language_set('UG.vgone', 'lug'), '{}'::uuid[], 'a contact who can no longer upload gets no note read');
select ok(public.wa_source_finish(tests.id('biz_a'), tests.id('n_new'), 'voice_language', true),
  'a link can be finished as waiting for the language');
reset role;

select * from finish();
rollback;
