-- B21 · migration 2 of 3: books_write_batch stores counterparties. Plan: plans/B21-review-loop.md (D6).
-- Specs: domain.md §9; ADR-0017; invariants 1, 8, 12.
--
-- Same signature, owner and grants as B20 (create or replace keeps them). One addition: an insert op's
-- txn may carry
--   counterparty: {key, by: 'phone' | 'name', display_name?, phone_masked?}
-- key is computed by the API (phone: HMAC of "phone:" + E.164, the dom §9 phone_hash; name: HMAC of
-- "cpname:" + the folded name). The row is upserted by (business_id, phone_hash | name_key) and its id
-- becomes the transaction's counterparty_id. Never a raw phone (invariant 12): only the hash and the mask.
-- Two batches naming the same key share one row (invariant 8).

create or replace function private.books_write_batch(p_business uuid, p_source uuid, p_ops jsonb, p_retention date)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status   public.source_status;
  v_refs     jsonb := '{}';
  v_op       jsonb;
  v_t        jsonb;
  v_c        jsonb;
  v_id       uuid;
  v_group    uuid;
  v_cp       uuid;
  v_key      text;
  v_name     text;
  v_mask     text;
  v_inserted integer := 0;
  v_attached integer := 0;
  v_cps      integer := 0;
begin
  if p_business is null or p_source is null or p_ops is null or p_retention is null then
    raise exception 'books_write_batch: arguments are required' using errcode = '22004';
  end if;
  if pg_catalog.jsonb_typeof(p_ops) <> 'array' or pg_catalog.jsonb_array_length(p_ops) > 5000 then
    raise exception 'books_write_batch: ops must be an array of at most 5000' using errcode = '22023';
  end if;

  select s.status into v_status from public.sources as s
   where s.business_id = p_business and s.id = p_source for update;
  if v_status is null then
    raise exception 'books_write_batch: source not found in this business' using errcode = 'P0002';
  end if;
  if v_status = 'extracted' then
    return pg_catalog.jsonb_build_object('already', true, 'inserted', 0, 'attached', 0, 'counterparties', 0,
                                         'refs', '{}'::jsonb);
  end if;
  if v_status <> 'extracting' then
    raise exception 'books_write_batch: source is %, not extracting', v_status using errcode = '22023';
  end if;

  for v_op in select e from pg_catalog.jsonb_array_elements(p_ops) as e loop
    case v_op ->> 'op'
    when 'insert' then
      v_t := v_op -> 'txn';
      if v_op ->> 'ref' is null or v_refs ? (v_op ->> 'ref') then
        raise exception 'books_write_batch: insert needs a new ref' using errcode = '22023';
      end if;
      if pg_catalog.jsonb_typeof(v_t -> 'amount_minor') <> 'string'
         or (v_t ? 'balance_after_minor' and pg_catalog.jsonb_typeof(v_t -> 'balance_after_minor') not in ('string', 'null')) then
        raise exception 'books_write_batch: money crosses JSON as strings (invariant 3)' using errcode = '22023';
      end if;
      v_group := null;
      if v_t ->> 'transfer_group' is not null then
        if not (v_refs ? (v_t ->> 'transfer_group')) then
          v_refs := v_refs || pg_catalog.jsonb_build_object(v_t ->> 'transfer_group', gen_random_uuid());
        end if;
        v_group := (v_refs ->> (v_t ->> 'transfer_group'))::uuid;
      end if;

      -- The counterparty (D6): upserted by its key, never trusted to name another business's row.
      v_cp := (v_t ->> 'counterparty_id')::uuid;
      v_c := v_t -> 'counterparty';
      if v_c is not null and pg_catalog.jsonb_typeof(v_c) <> 'null' then
        if v_cp is not null then
          raise exception 'books_write_batch: counterparty and counterparty_id are exclusive' using errcode = '22023';
        end if;
        v_key := v_c ->> 'key';
        if v_key is null or v_key !~ '^[0-9a-f]{64}$' then
          raise exception 'books_write_batch: a counterparty key is 64 hex characters' using errcode = '22023';
        end if;
        v_mask := v_c ->> 'phone_masked';
        v_name := pg_catalog.left(pg_catalog.btrim(coalesce(v_c ->> 'display_name', '')), 80);
        if v_name = '' then
          v_name := v_mask;
        end if;
        if v_name is null or v_name = '' then
          raise exception 'books_write_batch: a counterparty needs a name or a masked phone' using errcode = '22023';
        end if;
        if v_c ->> 'by' = 'phone' then
          if v_mask is null then
            raise exception 'books_write_batch: a phone counterparty carries its mask' using errcode = '22023';
          end if;
          insert into public.counterparties (business_id, display_name, phone_hash, phone_masked)
          values (p_business, v_name, v_key, v_mask)
          on conflict (business_id, phone_hash) where phone_hash is not null do nothing
          returning id into v_cp;
          if v_cp is null then
            select c.id into v_cp from public.counterparties as c
             where c.business_id = p_business and c.phone_hash = v_key;
          else
            v_cps := v_cps + 1;
          end if;
        elsif v_c ->> 'by' = 'name' then
          if v_mask is not null then
            raise exception 'books_write_batch: a name counterparty has no phone' using errcode = '22023';
          end if;
          insert into public.counterparties (business_id, display_name, name_key)
          values (p_business, v_name, v_key)
          on conflict (business_id, name_key) where name_key is not null do nothing
          returning id into v_cp;
          if v_cp is null then
            select c.id into v_cp from public.counterparties as c
             where c.business_id = p_business and c.name_key = v_key;
          else
            v_cps := v_cps + 1;
          end if;
        else
          raise exception 'books_write_batch: counterparty.by is phone or name' using errcode = '22023';
        end if;
      end if;

      insert into public.transactions (
        business_id, account_id, kind, direction, amount_minor, currency, occurred_at, description,
        external_ref, ref_leg, line_fingerprint, balance_after_minor, transfer_group_id, category_id,
        counterparty_id, confidence_bp, confidence_signals, status, extractor_version, prompt_version)
      values (
        p_business, (v_t ->> 'account_id')::uuid, (v_t ->> 'kind')::public.txn_kind,
        (v_t ->> 'direction')::public.txn_direction, (v_t ->> 'amount_minor')::bigint, v_t ->> 'currency',
        (v_t ->> 'occurred_at')::timestamptz, v_t ->> 'description', v_t ->> 'external_ref',
        coalesce(v_t ->> 'ref_leg', 'main')::public.txn_ref_leg, v_t ->> 'line_fingerprint',
        (v_t ->> 'balance_after_minor')::bigint, v_group, (v_t ->> 'category_id')::uuid,
        v_cp, (v_t ->> 'confidence_bp')::smallint,
        coalesce(v_t -> 'confidence_signals', '{}'::jsonb), (v_t ->> 'status')::public.txn_status,
        v_t ->> 'extractor_version', v_t ->> 'prompt_version')
      returning id into v_id;
      insert into public.transaction_sources (business_id, transaction_id, source_id, locator, excerpt)
      values (p_business, v_id, p_source, v_op -> 'locator', v_op ->> 'excerpt');
      v_refs := v_refs || pg_catalog.jsonb_build_object(v_op ->> 'ref', v_id);
      v_inserted := v_inserted + 1;
    when 'attach' then
      insert into public.transaction_sources (business_id, transaction_id, source_id, locator, excerpt)
      values (p_business, private.books_ref(v_refs, v_op ->> 'to'), p_source, v_op -> 'locator', v_op ->> 'excerpt')
      on conflict (transaction_id, source_id) do nothing;
      v_attached := v_attached + 1;
    when 'merge' then
      perform private.merge_transaction(p_business, private.books_ref(v_refs, v_op ->> 'from'),
                                        private.books_ref(v_refs, v_op ->> 'into'));
    when 'link' then
      perform private.link_transfer(p_business, private.books_ref(v_refs, v_op ->> 'out'),
                                    private.books_ref(v_refs, v_op ->> 'in'));
    else
      raise exception 'books_write_batch: unknown op %', coalesce(v_op ->> 'op', '(null)') using errcode = '22023';
    end case;
  end loop;

  update public.sources as s
     set status = 'extracted', parsed_at = pg_catalog.now(), retention_delete_after = p_retention
   where s.id = p_source;
  perform private.wa_source_finish(p_business, p_source, null, false);
  return pg_catalog.jsonb_build_object('already', false, 'inserted', v_inserted, 'attached', v_attached,
                                       'counterparties', v_cps, 'refs', v_refs);
end;
$$;
