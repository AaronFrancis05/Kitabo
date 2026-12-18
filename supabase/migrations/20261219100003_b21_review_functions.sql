-- B21 · migration 3: the review loop's definer functions (plan step 6, ADR-0019).
-- review_plan queues questions, review_next asks one, review_answer / review_rule apply a tap.
-- SEC-07: a question id from a button is untrusted. Each answer is checked against the sender's own
-- business (from wa_onboarding, never from the button), the sender, the expected step and needs_review.

-- A "No, change" tap moves the question on without answering it; a replay of that tap must not be
-- read as a wrong-step tap (invariant 8).
alter table private.review_questions
  add column change_inbound_id uuid unique references private.inbound_messages (id);
-- A queued question that is never sent may expire (D12), so it has no asked_at.
alter table private.review_questions drop constraint review_questions_asked;
alter table private.review_questions
  add constraint review_questions_asked check (state in ('queued', 'expired') or asked_at is not null);

-- ---------------------------------------------------------------- grants the functions need
grant select on public.transactions, public.categories, public.counterparties,
                public.corrections, public.categorization_rules to kitabo_definer;
grant update (status, kind, category_id) on public.transactions to kitabo_definer;
grant insert on public.corrections, public.categorization_rules to kitabo_definer;

-- ---------------------------------------------------------------- helpers

-- The book rows a WhatsApp question may be about: still needs_review, never from a statement that
-- didn't reconcile (D4), not a transfer pair or fee leg (invariant 6; step 2 offers neither), and not a
-- sale paid out with no customer (it can't be confirmed, §16.4).
create function private.review_askable(p_txn public.transactions)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select p_txn.status = 'needs_review'
     and p_txn.kind not in ('transfer', 'fee')
     and not (p_txn.kind = 'sale' and p_txn.direction = 'out' and p_txn.counterparty_id is null)
     and not coalesce(p_txn.confidence_signals -> 'hard_rules' ? 'reconciliation_failed', false);
$$;

-- ---------------------------------------------------------------- review_plan (D3, D12)
-- Queues up to 10 questions for the contact, oldest rows first. Earlier queued questions not yet sent
-- are expired first, and an asked question left open for a day is expired too. Safe to rerun.
create function private.review_plan(p_business uuid, p_wa_user text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not exists (select 1 from private.wa_onboarding as o
                  where o.wa_user_id = p_wa_user and o.business_id = p_business
                    and o.state in ('first_upload', 'active')) then
    raise exception 'review_plan: the contact does not keep this business''s books' using errcode = '42501';
  end if;

  update private.review_questions as q set state = 'expired'
   where q.wa_user_id = p_wa_user
     and (q.state = 'queued' or (q.state = 'asked' and q.asked_at < pg_catalog.now() - interval '24 hours'));

  insert into private.review_questions (business_id, wa_user_id, transaction_id, step, guess)
  select t.business_id, p_wa_user, t.id, 'guess',
         pg_catalog.jsonb_build_object('kind', t.kind, 'category_code', c.code)
    from public.transactions as t
    left join public.categories as c on c.business_id = t.business_id and c.id = t.category_id
   where t.business_id = p_business
     and private.review_askable(t)
     and not exists (select 1 from private.review_questions as q
                      where q.business_id = t.business_id and q.transaction_id = t.id
                        and q.state in ('queued', 'asked', 'answered'))
   order by t.occurred_at, t.id
   limit 10;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------- review_next (D3)
-- The question to send now: the one already asked (a retried send reuses it), else the oldest queued
-- one whose row can still be asked. Null when nothing is left.
create function private.review_next(p_wa_user text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
  v_q        private.review_questions;
  v_t        public.transactions;
  v_cp       public.counterparties;
begin
  select o.business_id into v_business from private.wa_onboarding as o
   where o.wa_user_id = p_wa_user and o.state in ('first_upload', 'active');
  if v_business is null then
    return null;
  end if;

  select * into v_q from private.review_questions as q
   where q.wa_user_id = p_wa_user and q.business_id = v_business and q.state = 'asked';

  if v_q.id is null then
    loop
      -- Oldest row first (D12); one review_plan gives its questions the same created_at.
      select q.* into v_q from private.review_questions as q
        join public.transactions as t on t.business_id = q.business_id and t.id = q.transaction_id
       where q.wa_user_id = p_wa_user and q.business_id = v_business and q.state = 'queued'
       order by t.occurred_at, t.id
       limit 1
       for update of q skip locked;
      exit when v_q.id is null;
      select * into v_t from public.transactions as t
       where t.business_id = v_business and t.id = v_q.transaction_id;
      if private.review_askable(v_t) then
        update private.review_questions as q set state = 'asked', asked_at = pg_catalog.now()
         where q.id = v_q.id
        returning * into v_q;
        exit;
      end if;
      update private.review_questions as q set state = 'expired' where q.id = v_q.id;
      v_q := null;
    end loop;
    if v_q.id is null then
      return null;
    end if;
  else
    select * into v_t from public.transactions as t
     where t.business_id = v_business and t.id = v_q.transaction_id;
  end if;

  if v_t.counterparty_id is not null then
    select * into v_cp from public.counterparties as c
     where c.business_id = v_business and c.id = v_t.counterparty_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'question_id', v_q.id,
    'step', v_q.step,
    'guess', v_q.guess,
    'amount_minor', v_t.amount_minor::text,  -- money crosses JSON as a string (V37)
    'currency', v_t.currency,
    'direction', v_t.direction,
    'business_date', v_t.business_date,
    'counterparty', coalesce(v_cp.display_name, v_cp.phone_masked));
end;
$$;

-- ---------------------------------------------------------------- review_open (D10)
-- The question open for the contact right now, without asking a new one: typed text is an answer only
-- to this one. Null when none is asked.
create function private.review_open(p_wa_user text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object('question_id', q.id, 'step', q.step, 'direction', t.direction)
    from private.review_questions as q
    join private.wa_onboarding as o
      on o.wa_user_id = q.wa_user_id and o.business_id = q.business_id and o.state in ('first_upload', 'active')
    join public.transactions as t on t.business_id = q.business_id and t.id = q.transaction_id
   where q.wa_user_id = p_wa_user and q.state = 'asked';
$$;

-- ---------------------------------------------------------------- shared checks for an answer
-- Returns the asked question the tap may answer, or null with p_result set to 'foreign' (another
-- business or contact: no reply, D9) or 'stale' (answered, expired, wrong step: "already have it").
create function private.review_open_question(p_wa_user text, p_question uuid, p_inbound uuid,
                                             p_steps text[], out o_business uuid,
                                             out o_question uuid, out o_result text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b     uuid;
  v_u     text;
  v_state text;
  v_step  text;
begin
  if not exists (select 1 from private.inbound_messages as i
                  where i.id = p_inbound and i.wa_user_id = p_wa_user) then
    raise exception 'review: the message is not this contact''s' using errcode = '42501';
  end if;
  select o.business_id into o_business from private.wa_onboarding as o
   where o.wa_user_id = p_wa_user and o.state in ('first_upload', 'active');

  select q.business_id, q.wa_user_id, q.state, q.step into v_b, v_u, v_state, v_step
    from private.review_questions as q where q.id = p_question for update;
  if v_b is null or o_business is null
     or v_b <> o_business or v_u <> p_wa_user then
    o_business := null;
    o_result := 'foreign';
    return;
  end if;
  if v_state <> 'asked' or not (v_step = any (p_steps)) then
    o_business := null;
    o_result := 'stale';
    return;
  end if;
  o_question := p_question;
end;
$$;

-- ---------------------------------------------------------------- review_answer (SEC-07)
-- p_action: 'y' (yes), 'x' (not mine), 'c' (change) on step guess; 'k:<kind>' on step change, with
-- p_category_code the country pack's default category for that kind (passed in: pack rules are data,
-- invariant 14; the category is checked against this business and the kind here and in the guard).
create function private.review_answer(p_wa_user text, p_question uuid, p_action text, p_inbound uuid,
                                      p_category_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business   uuid;
  v_q          private.review_questions;
  v_qid        uuid;
  v_result     text;
  v_t          public.transactions;
  v_profile    uuid;
  v_kind       public.txn_kind;
  v_cat        uuid;
  v_code       text;
  v_answer     text;
  v_status     public.txn_status;
  v_corr       uuid;
  v_cp         public.counterparties;
  v_key        text;
  v_offer      boolean := false;
  v_rule_q     uuid;
  v_out        jsonb;
begin
  if p_action is null or p_action !~ '^(y|x|c|k:[a-z_]{1,20})$' then
    raise exception 'review_answer: unknown action' using errcode = '22023';
  end if;

  -- A replay of the same message returns what it got the first time (invariant 8).
  select q.result into v_out from private.review_questions as q
   where q.answered_inbound_id = p_inbound and q.wa_user_id = p_wa_user and q.step in ('guess', 'change');
  if v_out is not null then
    return v_out || '{"replay": true}';
  end if;
  if exists (select 1 from private.review_questions as q
              where q.change_inbound_id = p_inbound and q.wa_user_id = p_wa_user) then
    return '{"result": "change", "replay": true}'::jsonb;
  end if;

  select r.o_business, r.o_question, r.o_result into v_business, v_qid, v_result
    from private.review_open_question(p_wa_user, p_question, p_inbound,
                                      case when p_action like 'k:%' then '{change}'::text[]
                                           else '{guess}'::text[] end) as r;
  if v_result is not null then
    return pg_catalog.jsonb_build_object('result', v_result);
  end if;
  select * into v_q from private.review_questions as q where q.id = v_qid;

  select * into v_t from public.transactions as t
   where t.business_id = v_business and t.id = v_q.transaction_id for update;
  if not private.review_askable(v_t) then
    update private.review_questions as q set state = 'expired' where q.id = v_q.id;
    return '{"result": "stale"}'::jsonb;
  end if;

  if p_action = 'c' then
    update private.review_questions as q set step = 'change', change_inbound_id = p_inbound
     where q.id = v_q.id;
    return '{"result": "change"}'::jsonb;
  end if;

  select o.profile_id into v_profile from private.wa_onboarding as o where o.wa_user_id = p_wa_user;

  if p_action = 'y' then
    v_answer := 'confirmed'; v_status := 'confirmed'; v_kind := v_t.kind; v_cat := v_t.category_id;
  elsif p_action = 'x' then
    v_answer := 'rejected'; v_status := 'rejected'; v_kind := null; v_cat := null;
  else
    -- Step 2 offers three kinds per direction (D1); anything else is refused.
    v_kind := substr(p_action, 3)::public.txn_kind;
    if not ((v_t.direction = 'in' and v_kind in ('sale', 'loan_in', 'capital_in'))
         or (v_t.direction = 'out' and v_kind in ('stock_purchase', 'expense', 'drawing'))) then
      raise exception 'review_answer: kind % is not offered for money %', v_kind, v_t.direction
        using errcode = '22023';
    end if;
    select c.id into v_cat from public.categories as c
     where c.business_id = v_business and c.code = p_category_code and c.archived_at is null
       and v_kind = any (c.allowed_kinds);
    if v_cat is null then
      raise exception 'review_answer: category % does not take kind %', p_category_code, v_kind
        using errcode = '22023';
    end if;
    v_answer := 'changed'; v_status := 'confirmed';
  end if;

  -- The status edge goes through transactions_guard (invariant 9); a sale paid out still needs its
  -- customer (§16.4), which the guard's check refuses.
  update public.transactions as t
     set status = v_status,
         kind = coalesce(v_kind, t.kind),
         category_id = case when v_answer = 'changed' then v_cat else t.category_id end
   where t.business_id = v_business and t.id = v_t.id;

  insert into public.corrections (business_id, transaction_id, counterparty_id, answer, before_kind,
                                  before_category_id, after_kind, after_category_id, answered_by)
  values (v_business, v_t.id, v_t.counterparty_id, v_answer, v_t.kind, v_t.category_id,
          v_kind, case when v_answer = 'rejected' then null else v_cat end, v_profile)
  returning id into v_corr;

  select c.code into v_code from public.categories as c where c.business_id = v_business and c.id = v_cat;

  insert into public.audit_log (business_id, actor_id, actor_kind, action, entity, entity_id, before, after)
  values (v_business, v_profile, case when v_profile is null then 'system' else 'user' end,
          'transaction.reviewed', 'transaction', v_t.id::text,
          pg_catalog.jsonb_build_object('status', v_t.status, 'kind', v_t.kind,
                                        'category_code', v_q.guess ->> 'category_code'),
          pg_catalog.jsonb_build_object('status', v_status, 'kind', coalesce(v_kind, v_t.kind),
                                        'category_code', case when v_answer = 'rejected'
                                                              then v_q.guess ->> 'category_code' else v_code end,
                                        'answer', v_answer, 'channel', 'whatsapp'));

  -- D2, D5: offer a rule at the 2nd answer ending in the same kind + category for this counterparty,
  -- unless a rule for it exists, one is being asked, or the owner already said no to this choice.
  if v_answer <> 'rejected' and v_t.counterparty_id is not null and v_cat is not null then
    select * into v_cp from public.counterparties as c
     where c.business_id = v_business and c.id = v_t.counterparty_id;
    v_key := coalesce(v_cp.phone_hash, v_cp.name_key);
    v_offer := v_key is not null
      and (select count(*) from public.corrections as r
            where r.business_id = v_business and r.counterparty_id = v_cp.id and r.answer <> 'rejected'
              and r.after_kind = v_kind and r.after_category_id = v_cat) >= 2
      and not exists (select 1 from public.categorization_rules as r
                       where r.business_id = v_business and r.match ->> 'counterparty_hash' = v_key)
      and not exists (select 1 from private.review_questions as q
                       where q.business_id = v_business and q.step = 'rule'
                         and q.guess ->> 'counterparty_id' = v_cp.id::text
                         and (q.state in ('queued', 'asked')
                              or (q.answer = 'rn' and q.guess ->> 'kind' = v_kind::text
                                  and q.guess ->> 'category_id' = v_cat::text)));
  end if;

  v_out := pg_catalog.jsonb_build_object('result', v_answer, 'kind', coalesce(v_kind, v_t.kind),
                                         'category_code', v_code);
  -- The guess question is answered before the rule question is asked: one asked per contact.
  update private.review_questions as q
     set state = 'answered', answer = p_action, answered_inbound_id = p_inbound,
         answered_at = pg_catalog.now(), correction_id = null,
         result = v_out || case when v_offer then '{"offer_rule": true}'::jsonb else '{}'::jsonb end
   where q.id = v_q.id;

  if v_offer then
    insert into private.review_questions (business_id, wa_user_id, transaction_id, step, state, guess,
                                          correction_id, asked_at)
    values (v_business, p_wa_user, v_t.id, 'rule', 'asked',
            pg_catalog.jsonb_build_object('kind', v_kind, 'category_code', v_code, 'category_id', v_cat,
                                          'counterparty_id', v_cp.id, 'key', v_key,
                                          'counterparty', coalesce(v_cp.display_name, v_cp.phone_masked)),
            v_corr, pg_catalog.now())
    returning id into v_rule_q;
    v_out := v_out || pg_catalog.jsonb_build_object('offer_rule', true, 'rule_question_id', v_rule_q,
                                                    'counterparty',
                                                    coalesce(v_cp.display_name, v_cp.phone_masked));
    update private.review_questions as q set result = v_out where q.id = v_q.id;
  end if;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------- review_rule (D2)
-- Yes creates the counterparty rule; no records the decline that stops later offers. Never a rule
-- without a yes.
create function private.review_rule(p_wa_user text, p_question uuid, p_yes boolean, p_inbound uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
  v_q        private.review_questions;
  v_qid      uuid;
  v_result   text;
  v_profile  uuid;
  v_rule     uuid;
  v_out      jsonb;
begin
  if p_yes is null then
    raise exception 'review_rule: yes or no' using errcode = '22023';
  end if;
  select q.result into v_out from private.review_questions as q
   where q.answered_inbound_id = p_inbound and q.wa_user_id = p_wa_user and q.step = 'rule';
  if v_out is not null then
    return v_out || '{"replay": true}';
  end if;

  select r.o_business, r.o_question, r.o_result into v_business, v_qid, v_result
    from private.review_open_question(p_wa_user, p_question, p_inbound, '{rule}'::text[]) as r;
  if v_result is not null then
    return pg_catalog.jsonb_build_object('result', v_result);
  end if;
  select * into v_q from private.review_questions as q where q.id = v_qid;

  select o.profile_id into v_profile from private.wa_onboarding as o where o.wa_user_id = p_wa_user;

  if p_yes then
    insert into public.categorization_rules (business_id, priority, match, set_kind, set_category_id,
                                             created_by, created_from_correction_id)
    values (v_business, 100, pg_catalog.jsonb_build_object('counterparty_hash', v_q.guess ->> 'key'),
            (v_q.guess ->> 'kind')::public.txn_kind, (v_q.guess ->> 'category_id')::uuid,
            v_profile, v_q.correction_id)
    on conflict (business_id, (match ->> 'counterparty_hash'))
      where match ? 'counterparty_hash' and (match - 'counterparty_hash') = '{}'::jsonb
      do nothing
    returning id into v_rule;
    if v_rule is not null then
      insert into public.audit_log (business_id, actor_id, actor_kind, action, entity, entity_id, before, after)
      values (v_business, v_profile, case when v_profile is null then 'system' else 'user' end,
              'categorization_rule.created', 'categorization_rule', v_rule::text, null,
              pg_catalog.jsonb_build_object('kind', v_q.guess ->> 'kind',
                                            'category_code', v_q.guess ->> 'category_code',
                                            'match', 'counterparty', 'channel', 'whatsapp'));
    end if;
    v_out := pg_catalog.jsonb_build_object('result', 'rule_created', 'created', v_rule is not null,
                                           'kind', v_q.guess ->> 'kind',
                                           'category_code', v_q.guess ->> 'category_code',
                                           'counterparty', v_q.guess ->> 'counterparty');
  else
    v_out := pg_catalog.jsonb_build_object('result', 'rule_declined');
  end if;

  update private.review_questions as q
     set state = 'answered', answer = case when p_yes then 'ry' else 'rn' end,
         answered_inbound_id = p_inbound, answered_at = pg_catalog.now(), result = v_out
   where q.id = v_q.id;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------- Data API wrappers (service_role only)
create function public.review_plan(p_business uuid, p_wa_user text)
returns integer language sql security invoker set search_path = ''
as $$ select private.review_plan(p_business, p_wa_user); $$;

create function public.review_open(p_wa_user text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.review_open(p_wa_user); $$;

create function public.review_next(p_wa_user text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.review_next(p_wa_user); $$;

create function public.review_answer(p_wa_user text, p_question uuid, p_action text, p_inbound uuid,
                                     p_category_code text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.review_answer(p_wa_user, p_question, p_action, p_inbound, p_category_code); $$;

create function public.review_rule(p_wa_user text, p_question uuid, p_yes boolean, p_inbound uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.review_rule(p_wa_user, p_question, p_yes, p_inbound); $$;

-- ---------------------------------------------------------------- grants, then owners (V57)
revoke execute on function
  private.review_askable(public.transactions),
  private.review_plan(uuid, text),
  private.review_next(text),
  private.review_open(text),
  private.review_open_question(text, uuid, uuid, text[]),
  private.review_answer(text, uuid, text, uuid, text),
  private.review_rule(text, uuid, boolean, uuid),
  public.review_plan(uuid, text),
  public.review_next(text),
  public.review_open(text),
  public.review_answer(text, uuid, text, uuid, text),
  public.review_rule(text, uuid, boolean, uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  private.review_askable(public.transactions),
  private.review_open_question(text, uuid, uuid, text[])
  to kitabo_definer;
grant execute on function
  private.review_plan(uuid, text),
  private.review_next(text),
  private.review_open(text),
  private.review_answer(text, uuid, text, uuid, text),
  private.review_rule(text, uuid, boolean, uuid),
  public.review_plan(uuid, text),
  public.review_next(text),
  public.review_open(text),
  public.review_answer(text, uuid, text, uuid, text),
  public.review_rule(text, uuid, boolean, uuid)
  to service_role;

grant create on schema private to kitabo_definer; -- ALTER … OWNER needs it, briefly (as in B03–B20)
alter function private.review_askable(public.transactions) owner to kitabo_definer;
alter function private.review_plan(uuid, text) owner to kitabo_definer;
alter function private.review_next(text) owner to kitabo_definer;
alter function private.review_open(text) owner to kitabo_definer;
alter function private.review_open_question(text, uuid, uuid, text[]) owner to kitabo_definer;
alter function private.review_answer(text, uuid, text, uuid, text) owner to kitabo_definer;
alter function private.review_rule(text, uuid, boolean, uuid) owner to kitabo_definer;
revoke create on schema private from kitabo_definer;
