-- B22 step 11a · a voice note's language is pinned on its first read, so a retry sends what the first
-- attempt sent, even if the owner changes the language in between (found live, s82; ADR-0021 D1;
-- SEC-25, SEC-26; invariants 1, 8).
begin;
\ir ../helpers/auth.psql
\ir ../helpers/tenants.psql
\ir ../helpers/books.psql
select tests.seed_two_tenants();
select tests.seed_books();

select plan(25);

-- ---------------------------------------------------------------- fence
select ok(not exists (select 1 from (values ('anon'), ('authenticated')) r(role), (values ('public.'), ('private.')) s(sch)
                       where has_function_privilege(r.role, s.sch || 'wa_voice_language_pin(uuid, text)', 'execute')),
  'anon and authenticated cannot execute the pin');
select ok(has_function_privilege('service_role', 'public.wa_voice_language_pin(uuid, text)', 'execute'),
  'service_role can execute the wrapper');
select ok((select p.prosecdef and p.proowner = 'kitabo_definer'::regrole and coalesce('search_path=""' = any (p.proconfig), false)
             from pg_proc p where p.oid = 'private.wa_voice_language_pin(uuid, text)'::regprocedure),
  'the private pin is SECURITY DEFINER, owned by kitabo_definer, with an empty search_path');
select ok(not (select prosecdef from pg_proc where oid = 'public.wa_voice_language_pin(uuid, text)'::regprocedure),
  'the wrapper is SECURITY INVOKER');
select ok((select p.proowner = 'kitabo_definer'::regrole from pg_proc p
            where p.oid = 'private.wa_voice_language_set(text, text)'::regprocedure),
  'the replaced language function is still owned by kitabo_definer');
select ok(not exists (select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
                                    (values ('select'), ('insert'), ('update')) p(priv)
                       where has_column_privilege(r.role, 'private.wa_source_links', 'voice_language', p.priv)),
  'no API role can touch the new column directly');
select is(tests.attempt_as(actor, 'a', $$ select public.wa_voice_language_pin(gen_random_uuid(), 'lug') $$), 'denied',
  actor || ' cannot pin a language')
  from unnest(array['anon', 'a_owner', 'a_staff', 'a_accountant', 'a_viewer']) as actor;

-- ---------------------------------------------------------------- fixtures (as the test superuser)
insert into private.wa_contacts (wa_user_id) values ('UG.p1'), ('UG.p2');
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values
  ('UG.p1', 'active', tests.id('biz_a'), tests.id('a_owner')),
  ('UG.p2', 'active', tests.id('biz_a'), tests.id('a_staff'));

create function pg_temp.note(p_name text, p_user text, p_status public.source_status, p_age interval)
returns void language plpgsql as $$
declare
  v_biz uuid := tests.id('biz_a');
  v_src uuid;
  v_in  uuid;
begin
  insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
  values (v_biz, 'voice_note', v_biz::text || '/' || gen_random_uuid()::text || '.ogg',
          encode(sha256(convert_to(p_name, 'UTF8')), 'hex'), 'audio/ogg', 100, 'whatsapp')
  returning id into v_src;
  update public.sources set status = 'stored' where id = v_src;
  if p_status = 'extracting' then update public.sources set status = 'extracting' where id = v_src; end if;
  insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
  values ('wamid.' || p_name, p_user, '1', 'audio', now(), '{}') returning id into v_in;
  insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id, created_at)
  values (v_src, v_biz, v_in, p_user, now() - p_age);
  insert into _t values (p_name, v_src);
end;
$$;
select pg_temp.note('p_first',   'UG.p1', 'stored',     '3 minutes');
select pg_temp.note('p_unread',  'UG.p1', 'stored',     '2 minutes');
select pg_temp.note('p_reading', 'UG.p1', 'extracting', '1 minute');
select pg_temp.note('p_other',   'UG.p2', 'stored',     '1 minute');

select throws_ok($$ update private.wa_source_links set voice_language = 'swa' $$, '23514', null,
  'the column refuses a language Kitabo does not offer');
create temp table _before on commit drop as select * from private.wa_source_links;

-- ---------------------------------------------------------------- pin
select tests.authenticate_service();
select throws_ok($$ select public.wa_voice_language_pin(gen_random_uuid(), 'swa') $$, '22023', null, 'an unknown language is refused');
select throws_ok($$ select public.wa_voice_language_pin(gen_random_uuid(), null) $$, '22023', null, 'a null language is refused');
select throws_ok($$ select public.wa_voice_language_pin(null, 'lug') $$, '22023', null, 'a null source is refused');
select is(public.wa_voice_language_pin(gen_random_uuid(), 'lug'), null, 'a source with no link pins nothing');

select is(public.wa_voice_language_pin(tests.id('p_first'), 'lug'), 'lug', 'the first read pins the language');
-- The s82 bug: the owner switched to English while the first read was retrying. Without the coalesce, this fails.
select is(public.wa_voice_language_pin(tests.id('p_first'), 'eng'), 'lug', 'a retry after a change still gets the first language');
reset role;
select is((select count(*)::int from (select * from private.wa_source_links except select * from _before) d), 1,
  'invariant 1: exactly one link changed, not another note or another contact''s');

-- ---------------------------------------------------------------- the answer and the pin
select tests.authenticate_service();
select is(public.wa_voice_language_pin(tests.id('p_unread'), 'lug'), 'lug', 'a note pinned, then its run died before reading');
select is(public.wa_voice_language_pin(tests.id('p_reading'), 'lug'), 'lug', 'a note pinned and being read');
select ok(public.source_move(tests.id('biz_a'), tests.id('p_first'), 'stored', 'extracting', null), 'the first note is being read too');
select is(public.wa_voice_language_set('UG.p1', 'eng'), array[tests.id('p_unread')], 'the answer reopens the unread note only');
reset role;
select is((select voice_language from private.wa_source_links where source_id = tests.id('p_unread')), null,
  'reopening clears its pin, so the answer is the language it is read in');
select is((select array_agg(voice_language order by created_at) from private.wa_source_links
            where source_id in (tests.id('p_first'), tests.id('p_reading'))), array['lug', 'lug'],
  'notes being read keep their pin');

select * from finish();
rollback;
