-- Smoke test for the pgTAP harness and the auth helpers (B02).
begin;
\ir ../helpers/auth.psql

select plan(5);

select has_extension('pgtap', 'pgTAP is installed');

create temp table _ids on commit drop as
  select tests.create_user('harness@example.test') as user_id;
grant select on _ids to anon, authenticated;

select tests.authenticate_as((select user_id from _ids));
select is(current_user::text, 'authenticated', 'authenticate_as switches to the authenticated role');
select is(auth.uid(), (select user_id from _ids), 'auth.uid() is the authenticated user');

select tests.clear_authentication();
select is(current_user::text, 'anon', 'clear_authentication switches to the anon role');
select is(auth.uid(), null, 'anon has no auth.uid()');

reset role;
select * from finish();
rollback;
