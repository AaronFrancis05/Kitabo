-- B19 · the SEC-03 sweep must be callable by the role its pg_cron job runs as.
-- 20261217100002 revoked EXECUTE from public and gave the function to kitabo_definer; on Supabase
-- `postgres` is not a superuser, so the hourly job would fail with "permission denied".
-- Only the owner may grant, so the grant runs as kitabo_definer (postgres is a member: it ran the
-- ALTER … OWNER TO kitabo_definer statements).
set role kitabo_definer;
grant execute on function private.wa_drop_unconsented() to postgres;
reset role;
