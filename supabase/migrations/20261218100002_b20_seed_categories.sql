-- B20 · seed a new business's categories when onboarding creates it (user decision, s57).
-- B19's wa_onboarding_agree created the business with no categories, so extracted rows got category_id
-- null. It now takes the country pack's category list as data (invariant 14: never SQL literals) and
-- seeds it in the same transaction as the business, membership and consents. The rest of the function
-- is B19's, unchanged. Businesses created before this have no categories: B20 step 13 seeds them once
-- through public.business_seed_categories (idempotent; codes already present are skipped).

grant insert on public.categories to kitabo_definer;
grant select (business_id, code) on public.categories to kitabo_definer; -- ON CONFLICT (business_id, code) reads them (V55)
grant execute on function private.seed_categories(uuid, jsonb) to kitabo_definer;

drop function public.wa_onboarding_agree(text, uuid, text);
drop function private.wa_onboarding_agree(text, uuid, text);

create function private.wa_onboarding_agree(p_wa_user_id text, p_inbound_id uuid, p_consent_version text,
                                             p_category_pack jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claim    text := private.wa_ob_claim(p_wa_user_id, p_inbound_id, 'consent_pending');
  v_uid      uuid;
  v_hash     text;
  v_mask     text;
  v_business uuid;
  v_kinds    public.consent_kind[] := array['terms', 'privacy', 'ai_processing', 'wa_templates']::public.consent_kind[];
begin
  if v_claim <> 'apply' then return private.wa_ob_skip(p_wa_user_id, v_claim); end if;
  if p_consent_version is null or p_consent_version !~ '^[0-9a-z][0-9a-z.-]{0,31}$' then
    raise exception 'wa_onboarding_agree: bad consent version' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(p_category_pack) is distinct from 'array' or pg_catalog.jsonb_array_length(p_category_pack) = 0 then
    raise exception 'wa_onboarding_agree: the category pack must be a non-empty JSON array' using errcode = '22023';
  end if;
  select o.auth_user_id, c.phone_hash, c.phone_masked into v_uid, v_hash, v_mask
    from private.wa_onboarding as o join private.wa_contacts as c on c.wa_user_id = o.wa_user_id
   where o.wa_user_id = p_wa_user_id;
  if v_uid is null then
    raise exception 'wa_onboarding_agree: no auth user id yet' using errcode = '22023';
  end if;
  if v_hash is null then
    raise exception 'wa_onboarding_agree: contact has no phone (D7)' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles as p where p.phone_hash = v_hash and p.id <> v_uid) then
    return private.wa_ob_skip(p_wa_user_id, 'phone_taken');
  end if;

  insert into public.profiles (id, phone_hash, phone_masked) values (v_uid, v_hash, v_mask)
  on conflict (id) do nothing;
  insert into public.businesses default values returning id into v_business;
  insert into public.memberships (business_id, profile_id, role) values (v_business, v_uid, 'owner');
  -- The country pack's categories, passed in as data (invariant 14), in this same transaction.
  perform private.seed_categories(v_business, p_category_pack);
  insert into public.consents (business_id, profile_id, kind, version)
  select v_business, v_uid, k, p_consent_version from pg_catalog.unnest(v_kinds) as k;

  perform private.audit_write(v_business, 'business.created', 'business', v_business::text, null,
                              pg_catalog.jsonb_build_object('source', 'wa_onboarding'));
  perform private.audit_write(v_business, 'membership.created', 'membership', v_uid::text, null,
                              pg_catalog.jsonb_build_object('role', 'owner'));
  perform private.audit_write(v_business, 'consent.granted', 'consent', null, null,
                              pg_catalog.jsonb_build_object('kinds', pg_catalog.to_jsonb(v_kinds), 'version', p_consent_version));

  -- One statement: wa_onboarding_business_after_agree ties business_id to the new state.
  update private.wa_onboarding as o
     set profile_id = v_uid, business_id = v_business,
         prev_state = o.state, state = 'business_name', last_inbound_id = p_inbound_id, asks = 0,
         updated_at = pg_catalog.now()
   where o.wa_user_id = p_wa_user_id;
  return pg_catalog.jsonb_build_object('result', 'ok') || private.wa_ob_row(p_wa_user_id);
end;
$$;

create function public.wa_onboarding_agree(p_wa_user_id text, p_inbound_id uuid, p_consent_version text, p_category_pack jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.wa_onboarding_agree(p_wa_user_id, p_inbound_id, p_consent_version, p_category_pack); $$;

-- For businesses that predate this migration (step 13) and for later pack additions. Idempotent.
create function public.business_seed_categories(p_business uuid, p_pack jsonb)
returns integer language sql security invoker set search_path = ''
as $$ select private.seed_categories(p_business, p_pack); $$;

revoke execute on function
  private.wa_onboarding_agree(text, uuid, text, jsonb),
  public.wa_onboarding_agree(text, uuid, text, jsonb),
  public.business_seed_categories(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function
  private.wa_onboarding_agree(text, uuid, text, jsonb),
  public.wa_onboarding_agree(text, uuid, text, jsonb),
  public.business_seed_categories(uuid, jsonb)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B19)
alter function private.wa_onboarding_agree(text, uuid, text, jsonb) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
