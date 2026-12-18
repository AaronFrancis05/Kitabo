-- B21 · migration 1 of 3: review loop tables. Plan: plans/B21-review-loop.md (D6, D7, D12).
-- Specs: domain.md §5, §9; flows §3, §9; ADR-0004, ADR-0018, ADR-0019; SEC-07, SEC-13, SEC-26.
--
--   * counterparties gain a name key (HMAC of the folded name) for rows with no phone (D6);
--   * public.corrections: one row per owner answer (business data: RLS, read by owner + accountant,
--     written only by the review definer functions of migration 3);
--   * categorization_rules remember the answer that created them, and a counterparty-only rule is
--     unique per business (stops a rule-insert race);
--   * private.review_questions: what Kitabo asked on WhatsApp, at which step, and the answer
--     (ADR-0018 system table: deny-all RLS, reached only through definer functions).
-- Checked before writing: public.counterparties held 0 rows locally and on Frankfurt (s67), so the
-- new CHECK validates nothing that exists.

-- ---------------------------------------------------------------- counterparties.name_key (D6)
alter table public.counterparties
  add column name_key text check (name_key ~ '^[0-9a-f]{64}$');
alter table public.counterparties
  add constraint counterparties_key_present check (phone_hash is not null or name_key is not null);
create unique index counterparties_name_key on public.counterparties (business_id, name_key)
  where name_key is not null;

-- ---------------------------------------------------------------- corrections (D7, D11)
create table public.corrections (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses (id) on delete cascade,
  transaction_id     uuid not null,
  counterparty_id    uuid,
  answer             text not null check (answer in ('confirmed', 'changed', 'rejected')),
  before_kind        public.txn_kind not null,
  before_category_id uuid,
  after_kind         public.txn_kind,
  after_category_id  uuid,
  answered_by        uuid references public.profiles (id) on delete set null,
  channel            text not null default 'whatsapp' check (channel in ('whatsapp')),
  created_at         timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, transaction_id)     references public.transactions (business_id, id),
  foreign key (business_id, counterparty_id)    references public.counterparties (business_id, id),
  foreign key (business_id, before_category_id) references public.categories (business_id, id),
  foreign key (business_id, after_category_id)  references public.categories (business_id, id),
  -- A rejection leaves the kind as it was; a confirmation or change records where the row ended.
  constraint corrections_after check ((answer = 'rejected') = (after_kind is null)),
  constraint corrections_after_category check (after_kind is not null or after_category_id is null)
);
-- The rule-offer count (D5) and every FK (advisor lint 0001).
create index corrections_counterparty_answer on public.corrections
  (business_id, counterparty_id, after_kind, after_category_id);
create index corrections_transaction on public.corrections (business_id, transaction_id);
create index corrections_before_category on public.corrections (business_id, before_category_id);
create index corrections_after_category on public.corrections (business_id, after_category_id);
create index corrections_answered_by on public.corrections (answered_by);

revoke all on public.corrections from anon, authenticated;
grant select on public.corrections to authenticated;
alter table public.corrections enable row level security;
-- sacco_viewer and staff see none of it (domain.md §2: the review history is the owner's books).
create policy corrections_select on public.corrections for select to authenticated
  using (private.is_member(business_id, '{owner,accountant}'));

-- ---------------------------------------------------------------- categorization_rules
alter table public.categorization_rules add column created_from_correction_id uuid;
alter table public.categorization_rules
  add constraint categorization_rules_correction_fk
  foreign key (business_id, created_from_correction_id) references public.corrections (business_id, id);
create index categorization_rules_correction on public.categorization_rules (business_id, created_from_correction_id);
-- One counterparty-only rule per counterparty and business (plan: failure modes).
create unique index categorization_rules_counterparty_only on public.categorization_rules
  (business_id, (match ->> 'counterparty_hash'))
  where match ? 'counterparty_hash' and (match - 'counterparty_hash') = '{}'::jsonb;

-- ---------------------------------------------------------------- private.review_questions (D7, D8)
create table private.review_questions (
  id                  uuid        primary key default gen_random_uuid(),  -- the opaque id in rv:<id>:<a>
  -- No FKs to public: B29 deletes by business_id (as outbound_messages).
  business_id         uuid        not null,
  wa_user_id          text        not null references private.wa_contacts (wa_user_id),
  transaction_id      uuid        not null,
  step                text        not null check (step in ('guess', 'change', 'rule')),
  state               text        not null default 'queued'
                                  check (state in ('queued', 'asked', 'answered', 'expired')),
  -- guess / change: {kind, category_code}; rule: {kind, category_code, category_id, counterparty_id, key}.
  guess               jsonb       not null check (jsonb_typeof(guess) = 'object'),
  -- Rule step only: the answer that prompted the offer (becomes created_from_correction_id).
  correction_id       uuid,
  wa_message_id       text        check (char_length(wa_message_id) between 1 and 256),
  answer              text        check (answer ~ '^[a-z_:]{1,40}$'),
  answered_inbound_id uuid        unique references private.inbound_messages (id),
  -- What review_answer / review_rule returned, for a replay with the same inbound (invariant 8).
  result              jsonb       check (result is null or jsonb_typeof(result) = 'object'),
  created_at          timestamptz not null default now(),
  asked_at            timestamptz,
  answered_at         timestamptz,
  constraint review_questions_rule_correction check ((step = 'rule') = (correction_id is not null)),
  constraint review_questions_answered check ((state = 'answered') = (answered_at is not null)),
  constraint review_questions_asked check (state = 'queued' or asked_at is not null)
);
-- One question on screen per contact (D3), and one live question per transaction.
create unique index review_questions_one_asked on private.review_questions (wa_user_id) where state = 'asked';
create unique index review_questions_one_live on private.review_questions (transaction_id)
  where state in ('queued', 'asked');
create index review_questions_queue on private.review_questions (wa_user_id, state, created_at);
create index review_questions_business on private.review_questions (business_id, transaction_id);
comment on table private.review_questions is
  'Review questions asked on WhatsApp and their answers (B21). System table (ADR-0018): deny-all RLS.';

alter table private.review_questions enable row level security;
-- No policies: deny-all for every role that doesn't bypass RLS.
revoke all on table private.review_questions from public, anon, authenticated, service_role;
grant select, insert, update on table private.review_questions to kitabo_definer;
