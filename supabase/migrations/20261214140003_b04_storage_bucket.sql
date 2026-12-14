-- B04 · migration 3 of 3: the private `sources` bucket (SEC-30, V59).
-- Objects live at <business_id>/<uuid>[.ext] (the same rule as public.sources.storage_path).
-- Only system paths (service role, which bypasses these policies) write. Owner, staff and accountant
-- may read their own business's folder; the API issues 60 s signed URLs after an RLS-checked lookup (B20, Q29).

insert into storage.buckets (id, name, public)
values ('sources', 'sources', false)
on conflict (id) do update set public = false;

create policy sources_bucket_select on storage.objects for select to authenticated
  using (
    bucket_id = 'sources'
    -- CASE, not AND: the cast must never run on a name that isn't a uuid folder.
    and private.is_member(
          case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               then ((storage.foldername(name))[1])::uuid
          end,
          '{owner,staff,accountant}')
  );
