-- B20 · wa_inbound_drop_body: the password answer's body is dropped (plans/B20-media-pipeline.md D2;
-- invariant 12).
begin;
select plan(7);

select ok(not has_function_privilege('anon', 'public.wa_inbound_drop_body(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.wa_inbound_drop_body(uuid)', 'execute')
          and has_function_privilege('service_role', 'public.wa_inbound_drop_body(uuid)', 'execute'),
  'wa_inbound_drop_body: service_role only');
select ok((select p.prosecdef and p.proowner = 'kitabo_definer'::regrole from pg_proc p
            where p.oid = 'private.wa_inbound_drop_body(uuid)'::regprocedure),
  'the private function is SECURITY DEFINER, owned by kitabo_definer');

insert into private.wa_contacts (wa_user_id, last_inbound_at) values ('UG.pw092', now());
insert into private.inbound_messages (id, wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status) values
  ('00000000-0000-4000-8000-000000000b01', 'wamid.pw092.1', 'UG.pw092', '100', 'text', now(),
   '{"type":"text","text":{"body":"secret-092"}}', 'received'),
  ('00000000-0000-4000-8000-000000000b02', 'wamid.pw092.2', 'UG.pw092', '100', 'document', now(),
   '{"type":"document","document":{"id":"m092"}}', 'received');

set local role service_role;
select ok(public.wa_inbound_drop_body('00000000-0000-4000-8000-000000000b01'), 'a text body is dropped');
select ok(not public.wa_inbound_drop_body('00000000-0000-4000-8000-000000000b01'), 'a second call drops nothing');
select ok(not public.wa_inbound_drop_body('00000000-0000-4000-8000-000000000b02'), 'a media row is left alone');
reset role;

select is((select payload_redacted from private.inbound_messages where id = '00000000-0000-4000-8000-000000000b01'),
  '{"type":"text","dropped":true}'::jsonb, 'only the type and the dropped flag remain');
select ok((select payload_redacted::text not like '%secret-092%' and status = 'received'
             from private.inbound_messages where id = '00000000-0000-4000-8000-000000000b01'),
  'the body is gone and the status is the caller''s to set');

select * from finish();
rollback;
