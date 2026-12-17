-- B20 · wa_inbound_parked: a contact's held (parked) messages, listed only once the contact can upload
-- (plans/B20-media-pipeline.md D10, s58 decision; SEC-03; invariant 1).
begin;
select plan(7);

select ok(not has_function_privilege('anon', 'public.wa_inbound_parked(text)', 'execute')
          and not has_function_privilege('authenticated', 'public.wa_inbound_parked(text)', 'execute')
          and has_function_privilege('service_role', 'public.wa_inbound_parked(text)', 'execute'),
  'wa_inbound_parked: service_role only');
select ok((select p.prosecdef and p.proowner = 'kitabo_definer'::regrole from pg_proc p
            where p.oid = 'private.wa_inbound_parked(text)'::regprocedure),
  'the private function is SECURITY DEFINER, owned by kitabo_definer');

-- Contacts: ready (first_upload), mid-setup (wallets), another ready one (active), one who declined.
insert into public.businesses (id, name) values
  ('00000000-0000-4000-8000-00000000a091', 'Parked A'), ('00000000-0000-4000-8000-00000000b091', 'Parked B');
insert into private.wa_contacts (wa_user_id, last_inbound_at)
  values ('UG.pk091a', now()), ('UG.pk091m', now()), ('UG.pk091b', now()), ('UG.pk091d', now());
insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values
  ('UG.pk091a', 'first_upload', '00000000-0000-4000-8000-00000000a091', gen_random_uuid()),
  ('UG.pk091m', 'wallets', '00000000-0000-4000-8000-00000000a091', gen_random_uuid()),
  ('UG.pk091b', 'active', '00000000-0000-4000-8000-00000000b091', gen_random_uuid()),
  ('UG.pk091d', 'declined', null, null);
insert into private.inbound_messages (id, wa_message_id, wa_user_id, phone_number_id, type, sent_at, received_at, payload_redacted, status) values
  ('00000000-0000-4000-8000-000000000a01', 'wamid.pk091.1', 'UG.pk091a', '100', 'document', now(), now() - interval '3 minutes', '{}', 'parked'),
  ('00000000-0000-4000-8000-000000000a02', 'wamid.pk091.2', 'UG.pk091a', '100', 'image',    now(), now() - interval '2 minutes', '{}', 'parked'),
  ('00000000-0000-4000-8000-000000000a03', 'wamid.pk091.3', 'UG.pk091a', '100', 'text',     now(), now() - interval '1 minute',  '{}', 'processed'),
  ('00000000-0000-4000-8000-000000000a04', 'wamid.pk091.4', 'UG.pk091m', '100', 'document', now(), now(), '{}', 'parked'),
  ('00000000-0000-4000-8000-000000000a05', 'wamid.pk091.5', 'UG.pk091b', '100', 'document', now(), now(), '{}', 'parked'),
  ('00000000-0000-4000-8000-000000000a06', 'wamid.pk091.6', 'UG.pk091d', '100', 'document', now(), now(), '{}', 'parked');

set local role service_role;
select is(public.wa_inbound_parked('UG.pk091a'),
  array['00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-000000000a02']::uuid[],
  'first_upload: its parked rows only, oldest first (no processed row, no other contact''s)');
select is(public.wa_inbound_parked('UG.pk091b'), array['00000000-0000-4000-8000-000000000a05']::uuid[], 'active: its parked row');
select is(public.wa_inbound_parked('UG.pk091m'), '{}'::uuid[], 'mid-setup: nothing (onboarding still owns it)');
select is(public.wa_inbound_parked('UG.pk091d'), '{}'::uuid[], 'declined: nothing (SEC-03 drops it)');
select is(public.wa_inbound_parked('UG.pk091zz'), '{}'::uuid[], 'an unknown contact: nothing');
reset role;

select * from finish();
rollback;
