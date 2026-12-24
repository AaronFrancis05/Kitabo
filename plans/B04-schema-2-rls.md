# B04 · Schema 2: accounts, categories, counterparties, sources, transactions, transaction_sources, rules + RLS

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Close B03 (tick step 11 with the CI job link, set the plan to done), then start B04 (schema 2: accounts, sources, transactions + RLS). Load its context-map row, write plans/B04-…md, and stop for approval before writing code."
**Builds on:** B03 ([plan](B03-schema-1-rls.md); PR #4 draft, stacked on #3) · **Gate:** none (Gate A passed) · **Branch:** `b04-schema-2-rls`, stacked on `b03-schema-1-rls` until PRs #1, #3 and #4 merge, then rebased onto `main`

## Goal

The books exist in Postgres. A business has wallets (`accounts`), categories, counterparties, uploaded files (`sources`), and `transactions` that each point to the file line, receipt box or voice clip they came from. The database itself refuses the ledger's impossible states: a negative amount, a one-legged transfer, a transaction with no proof, an illegal status jump, or a row that points at another tenant's account. Owners, staff and accountants can read their own business's books and answer review questions. Nobody can see another business's books, and every edit lands in `audit_log`.

## Out of scope

- `inbound_messages` and `sources.inbound_message_id`: B18. `outbound_messages`, `ai_usage`: B18 and B08.
- `categorization_rules.created_from_correction_id`: B21 (the corrections design).
- Creating transactions from the web (manual capture, with its source and proof row in one call): one function in B06/F06.
- How money leaves the API as a string (views, RPCs or `::text` selects): B06. B04 only proves the column holds 9007199254740993 exactly.
- The real `packages/country-packs/ug/categories.json`: B05/B19. B04 seeds from a test fixture.
- Signed URLs (60 s) and their expiry test (the rest of SEC-30): B20.
- Reports, tax estimates, share links, subscriptions and payments: B25–B27.

## Decisions

Answered by the user (s14):
- **Categories are per-business copies.** `private.seed_categories(business_id, pack jsonb)` copies a country pack's categories into a new business, so `business_id` is never null and invariant 1 and the SEC-25 guard need no exemption. Custom categories sit in the same table with `is_custom = true`. A pack update needs a backfill migration. The pack arrives as an argument, never as SQL literals (invariant 14).
- **Users write review fields only.** Column grants allow `UPDATE (status, kind, category_id, counterparty_id)` on `transactions`, for owner and accountant on any row and for staff only on rows they captured (`captured_by = auth.uid()`). Inserts into transactions, sources and transaction_sources are system paths (service role, SEC-26).
- **A DB trigger audits transaction edits.** `private.transactions_audit()` (SECURITY DEFINER, owned by `kitabo_definer`) runs AFTER UPDATE and writes only the changed columns to `audit_log`, as action `transaction.updated`. Transactions hold no phone numbers, so nothing needs redacting.
- **The storage bucket and its policies come now.** A migration creates a private `sources` bucket. `storage.objects` lets owner, staff and accountant SELECT objects under their business's folder; there's no write policy for `authenticated`. A CHECK pins `sources.storage_path` to `<business_id>/<uuid>[.ext]`.

Defaults I picked; each can be changed at approval:
- **Composite tenant FKs.** Each parent gets `unique (business_id, id)`, and each child references `(business_id, <parent>_id)`. A row can't point at another tenant's account, category, counterparty, source or transaction, even through the service role, which bypasses RLS.
- **`confidence_bp smallint` (0–10000)**, not the ERD's `numeric`: invariant 3 says rates are integer bp, and invariant 7 sets the threshold at 8000. I'll update the ERD line in domain.md §15.
- **Source statuses follow flows §10** (`received, stored, duplicate, needs_password, extracting, extracted, failed, purged`). domain.md §6 lists fewer; I'll fix that line. `unique (business_id, sha256) where status <> 'duplicate'`.
- **`business_date` is set by a trigger**, from `occurred_at at time zone businesses.timezone` (invariant 4). Users can't write it, because no grant covers it.
- **Status changes are enforced by a trigger** that encodes flows §9 edge by edge (invariant 9). Inserts may only be `needs_review`, or `confirmed` with `confidence_bp ≥ 8000` (invariant 7). Users can't reach `merged`: `merged_into_id` isn't granted, and the CHECK `merged ⇔ merged_into_id is not null` fails.
- **Two deferred constraint triggers** run at commit: every non-merged transaction has ≥ 1 `transaction_sources` row (dom §16.5, invariant 5), and every `transfer_group_id` has exactly 2 non-merged legs, out + in, with equal amount and currency on different accounts (§16.2, invariant 6).
- **`prompt_version` is NOT NULL** (invariant 5); deterministic parsers write `'none'`. `extractor_version` is NOT NULL.
- **`captured_by uuid null → profiles(id)`** records who sent the item (null = system). This is what "staff: own captures only" (dom §2) needs.
- **`transaction_sources.excerpt`** (the 1-line text kept after retention, dom §6) is ≤ 200 chars, with a CHECK that refuses any run of 9+ digits, as a backstop against an unmasked phone (invariant 12).
- **`balance_after_minor` and `opening_balance_minor` may be zero or negative.** They are balances, not amounts, so invariant 3's `> 0` applies to `amount_minor` only.
- **One active cash account per business** (partial unique) and `unique (business_id, provider, msisdn_hash)`. `msisdn_masked` must match `^[0-9]{4}X{5}[0-9]{3}$`.
- **`sacco_viewer` gets nothing on B04 tables.** Per dom §2 they see only reports shared with them (B26).
- **Who sees what:**

  | Table | select | insert | update | delete |
  |---|---|---|---|---|
  | accounts | O, S, A | — (system) | O: `display_name`, `archived_at` | — |
  | categories | O, S, A | O, A: custom only (`is_custom` forced true) | O, A: `name_en`, `name_lg`, `archived_at` on custom rows | — (codes never reused) |
  | counterparties | O, S, A | — (system) | O, S, A: `display_name` | — |
  | sources | O, S, A | — (system) | — (system) | — (retention job, system) |
  | transactions | O, S, A | — (system; web capture in B06) | O, A any row; S own captures: `status`, `kind`, `category_id`, `counterparty_id` | — |
  | transaction_sources | O, S, A | — (system) | — | — |
  | categorization_rules | O, A | O, A | O, A: `priority`, `match`, `set_kind`, `set_category_id` | O, A |
  | storage `sources` bucket | O, S, A, own folder | — | — | — |

  O = owner, S = staff, A = accountant. `anon` gets nothing; `sacco_viewer` gets nothing here.
- **Three migrations:** `b04_books_reference` (enums, accounts, categories, counterparties, `seed_categories`), `b04_sources_and_transactions` (the rest, plus triggers, grants and policies), and `b04_storage_bucket`.

## Context

- Invariants touched (CLAUDE.md #): 1, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14.
- ADRs: 0004 (user-scoped access, definer functions), 0008 (money as bigint minor units).
- Doc sections: dom §2–9, §15, §16; flo §9, §10; thr TB5, TB6; SEC-13, SEC-25, SEC-26, SEC-29, SEC-30.
- Facts: V53 (bigint as a JSON number), V54 (`(select auth.uid())`, index policy columns), V55 (definers in `private`), V56 (advisors are hosted only), V57 (grants before `alter owner`; `RETURNING` needs SELECT), V58. Q16 (retention N) stays open; it doesn't block, because `retention_delete_after` is nullable and B20 code sets it.
- Area rule: `.claude/rules/database.md` (loads by path).
- Skills and docs: Supabase `search_docs` for storage buckets and `storage.objects` policies in migrations (step 1); Supabase CLI 3.6.0 via `pnpm dlx`.
- Code read: `supabase/migrations/20261214100904_b03_tenancy_tables.sql` (the `is_member`, `audit_write` and grant patterns); `supabase/tests/helpers/tenants.psql` (`seed_two_tenants`, `attempt_as`, `matrix`); `supabase/tests/database/001_rls_guard.test.sql`.

## Design

- **Principle:** the database is the last line that can't be skipped, so every ledger rule that can be written as a constraint is one, and the tests attack each constraint directly.
- **Data:**
  - Enums: `account_kind`, `account_provider`, `txn_kind` (the 10 kinds of §4), `txn_direction`, `txn_status`, `source_kind` (8, §6), `source_status` (8, flo §10).
  - `accounts(id, business_id, kind, provider, display_name, msisdn_hash, msisdn_masked, currency char(3), opening_balance_minor bigint, opening_balance_date, archived_at, created_at, updated_at)`. CHECKs: `provider is not null ⇔ kind = 'mobile_money'`; masked and hash both set or both null.
  - `categories(id, business_id, code, name_en, name_lg, allowed_kinds txn_kind[] (non-empty), is_custom, archived_at, …)`, with `unique (business_id, code)` and `code ~ '^[a-z][a-z0-9_]*$'`.
  - `counterparties(id, business_id, display_name, phone_hash, phone_masked, kind_hint txn_kind, …)`, with `unique (business_id, phone_hash) where phone_hash is not null`.
  - `sources(id, business_id, kind, storage_path, sha256, mime, bytes, status, received_via ('whatsapp'|'web'), retention_delete_after, parsed_at, error, created_by, …)`. CHECKs: the path regex; `sha256 ~ '^[0-9a-f]{64}$'`; `bytes > 0`.
  - `transactions(id, business_id, account_id, kind, direction, amount_minor bigint > 0, currency, occurred_at, business_date, description, external_ref, line_fingerprint, balance_after_minor, transfer_group_id, category_id, counterparty_id, confidence_bp, confidence_signals jsonb object, status, merged_into_id, efris_fdn, extractor_version, prompt_version, captured_by, …)`.
    - Row CHECKs: kind/direction is a combination allowed by §4 (§16.3); `kind = 'transfer' ⇔ transfer_group_id is not null`; a `sale` going `out` has a counterparty or is `needs_review` (§16.4); `merged ⇔ merged_into_id is not null` and `merged_into_id <> id` (§16.6).
    - Uniques: `(business_id, account_id, external_ref) where external_ref is not null` and `(business_id, account_id, line_fingerprint) where … not null` (§7, invariant 8).
    - Indexes: `(business_id, business_date desc)`, `(business_id) where status = 'needs_review'`, `transfer_group_id`, each FK, and `captured_by` (V54: index the columns a policy filters on).
  - `transaction_sources(business_id, transaction_id, source_id, locator jsonb, excerpt, created_at)`, PK `(transaction_id, source_id)`. `locator` must match one of the 4 shapes in §6, checked by an immutable `private.locator_valid(jsonb)`.
  - `categorization_rules(id, business_id, priority int, match jsonb object, set_kind, set_category_id, hits int ≥ 0, last_hit_at, created_by, …)`, with CHECK `set_kind or set_category_id is not null`.
  - Functions, all in `private`, with `search_path = ''`:
    - `transactions_guard()`, BEFORE INSERT/UPDATE, invoker: sets `business_date`; currency = the business's `base_currency` (§16.1); `kind = any(category.allowed_kinds)` (§16.7); the status edges of flo §9; the merge target isn't itself merged.
    - `transactions_have_source()` and `transfer_pair_ok()`: deferred constraint triggers on `transactions` and `transaction_sources`.
    - `transactions_audit()`: definer, AFTER UPDATE.
    - `seed_categories(uuid, jsonb)`: definer, EXECUTE for `service_role` only.
    - `set_updated_at()`: reused from B03.
  - pgTAP files `020_accounts` … `029_transactions_audit`, built on `tests.matrix()`. Each table is tested for the 4 roles × select, insert, update and delete × own and other tenant, plus the staff-own-captures cases and one case per §16 invariant. A new `tests.seed_books()` adds 2 accounts, 3 categories, 1 counterparty, 1 source, a confirmed sale and a transfer pair to each tenant.
- **Contracts:** none. `packages/contracts` gains money schemas in B06.
- **Flow:** no runtime flow yet. The [transaction] boundary matters: a system import writes transactions + transaction_sources (+ both transfer legs) in one transaction, and the deferred triggers check them at COMMIT.
- **Invariants:**
  - 1: RLS through `is_member()` on all 7 tables + the bucket; composite FKs stop cross-tenant pointers.
  - 3: `bigint > 0`, `char(3)`, no floats; `confidence_bp` is integer bp.
  - 4: `timestamptz`; `business_date` comes from the business's timezone.
  - 5: a deferred trigger requires ≥ 1 source; extractor and prompt versions are NOT NULL.
  - 6: a deferred trigger checks the pairs.
  - 7: an insert can't be `confirmed` below 8000.
  - 8: the dedupe uniques.
  - 9: the status-edge trigger.
  - 12: masked-format CHECKs and the excerpt digit-run CHECK.
  - 13: the audit trigger only inserts.
  - 14: categories come from pack data, not SQL.
- **Failure modes:** a migration fails partway → it rolls back (each migration is one transaction); fix it in a new local reset, since none is pushed until step 11. A system import missing a proof row or a transfer leg → COMMIT fails, so nothing half-written lands; the job retries (B07). The audit trigger fails → the user's update rolls back with it (fail closed).
- **Trade-offs:** constraint triggers over app-level checks. The strongest rejected option is checking in `packages/domain` only, which is faster to change but skippable by any system path or SQL console. Cost: commit-time checks on bulk imports (≈ 1 indexed lookup per row; fine for a 500-line statement).

## Cost

No AI calls and no WhatsApp sends. Real spend: $0. Cap: $0; any spend needs your yes.

## Steps

- [x] 1. Branch `b04-schema-2-rls` off `b03-schema-1-rls`. Supabase `search_docs`: creating a bucket in a migration, `storage.objects` policies with `storage.foldername()`, whether `authenticated` needs SELECT on `storage.objects` for a later signed URL (check: V59+ rows in facts.md with URLs). s14: V59 (buckets via SQL, `storage.objects` policies by folder); what `createSignedUrl` needs is not documented → Q29 for B20.
- [x] 2. Migration `b04_books_reference` (check: `pnpm db:reset` applies cleanly). s14: applied; `seed_categories` is a plain invoker function with EXECUTE for `service_role` only (service_role already bypasses RLS), not a definer.
- [x] 3. Migration `b04_sources_and_transactions` (check: `db:reset` clean; I read the catalog back: RLS on for all 7 tables, each CHECK, unique and composite FK listed above, 3 triggers + 2 deferred constraint triggers, definer functions owned by `kitabo_definer` with `search_path=""`). s14: 6 migrations apply; catalog: 7 tables RLS on with policies; `transactions` 14 CHECK, 6 FK, 12 indexes; 3 deferrable initially-deferred constraint triggers; only `transactions_audit` is a definer (owner `kitabo_definer`); all `search_path=""`. Fixed before the first run: plpgsql reads every record field a CASE names, so `new`/`old` access was split into if-branches.
- [x] 4. Migration `b04_storage_bucket` (check: `db:reset` clean; `storage.buckets` shows `sources` with `public = false`). s14: `storage.buckets` → `sources | f`; policy `sources_bucket_select` (the uuid cast is inside a CASE, so it never runs on a non-uuid folder).
- [x] 5. `tests.seed_books()` + `020_accounts`, `021_categories` (incl. `seed_categories`), `022_counterparties` (check: `pnpm db:test` PASS). s14: `Files=11, Tests=341 … Result: PASS` (after fixing 020's plan count, 38 → 39).
- [x] 6. `023_sources`, `026_transaction_sources`, `027_categorization_rules` (check: PASS). s14: `Files=14, Tests=462 … Result: PASS`.
- [x] 7. `024_transactions_rls`: the matrix + staff own vs others' captures + users can't write any ungranted column (check: PASS). s14: `Files=16, Tests=545 … Result: PASS` (with step 8).
- [x] 8. `025_transactions_invariants`: one failing case per §16.1–7, every allowed and forbidden flo §9 edge, the insert-confirmed-below-8000 case, the cross-tenant composite FK, and 9007199254740993 read back exactly as `amount_minor::text` (check: PASS). s14: 025 has 40 cases; PASS on first run, so step 10 proves they bite.
- [x] 9. `028_storage_bucket` and `029_transactions_audit` (check: PASS; `001_rls_guard` still PASS with 12 tables). s14: `Files=18, Tests=592 … Result: PASS`; `001_rls_guard` PASS over 12 tables.
- [x] 10. **Break it:** (a) drop the `transactions_have_source` trigger → 025 FAILS; (b) `is_member()` → `true` → cross-tenant cases FAIL; (c) drop the `(business_id, account_id)` composite FK → the cross-tenant-pointer case FAILS. `pnpm db:reset` after each → PASS (check: the three result lines recorded). s14: (a) trigger dropped → `Result: FAIL`, exactly 025 test 29 (the `transaction_sources` side kept its own trigger, so test 30 held); (b) `is_member()` → `true` → FAIL in all 8 B04 files, 91 B04 assertions (plus B03 files); (c) FK dropped → FAIL, exactly 025 test 36. Restored (a) and (c) by hand → PASS; `pnpm db:reset` → `Files=18, Tests=592 … Result: PASS`. Found on the way: a throws_ok that does not throw leaves `set constraints all immediate` on, so every deferred-check case now ends with `set constraints all deferred`.
- [x] 11. **Ask you first**, then `pnpm dlx supabase@3.6.0 db push` to `bqmskqgomarrtlgrxjmi`; MCP `get_advisors` security + performance (check: `migration list --linked` local = remote; security advisors `[]`). s14: approved by the user; dry run listed exactly the 3 B04 migrations; `db push --remote` applied them; `migration list --linked` local = remote. Advisors: security `[]`; performance INFO only (3 `unindexed_foreign_keys` + `unused_index`). With the user's approval, a 4th migration `b04_fk_indexes` (3 indexes) → `db:test` PASS 592 → pushed → the unindexed-FK lints are gone; security still `[]`; only INFO `unused_index` ×19 on the empty tables. Remote catalog: bucket `sources public=false`, policy present, 3 definers owned by `kitabo_definer` with `search_path=""`, 3 deferred triggers.
- [x] 12. Close out: `pnpm lint && pnpm typecheck && pnpm test` green; domain.md §6 and §15 line fixes; CI `db` job green once you ask for a push; Result, What we learned, memory.md, sessions.md; propose database.md and context-map edits. s14: PR #5 (commit `9ccc257`) CI run 49280081557 all green: gitleaks, check, docker, and `db` → `Files=18, Tests=592 … Result: PASS` ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49280081557/job/151620329327)). database.md gained 3 lines (user-approved).

## Files

- Create: `supabase/migrations/<ts>_b04_books_reference.sql`, `<ts>_b04_sources_and_transactions.sql`, `<ts>_b04_storage_bucket.sql`; `supabase/tests/helpers/books.psql`; `supabase/tests/database/020_accounts.test.sql` … `029_transactions_audit.test.sql`.
- Change: `docs/facts.md` (V59+), `docs/architecture/domain.md` (§6 status list, §15 `confidence_bp`), `docs/security/threat-model.md` (SEC-13, SEC-25 and SEC-30 status), `memory.md`, `docs/history/sessions.md`, this plan.

## Acceptance criteria

- WHEN a member of business A (any role) queries any B04 table or the `sources` bucket KITABO SHALL return nothing that belongs to business B.
- WHEN a sacco_viewer queries any B04 table KITABO SHALL return no rows.
- WHEN staff update a transaction they didn't capture KITABO SHALL refuse it; WHEN they update one they captured, only `status`, `kind`, `category_id` and `counterparty_id` SHALL change.
- WHEN a transaction is committed without a `transaction_sources` row, or a transfer group doesn't have exactly one out and one in leg of equal amount on different accounts, KITABO SHALL refuse the COMMIT.
- WHEN a status change is not an edge of flo §9, or an insert is `confirmed` with `confidence_bp < 8000`, KITABO SHALL refuse it.
- WHEN any row references an account, category, counterparty, source or transaction of another business KITABO SHALL refuse it, even for the service role.
- WHEN a transaction is updated KITABO SHALL write one `audit_log` row with the changed columns, and the actor from the JWT.
- WHEN `amount_minor = 9007199254740993` is stored KITABO SHALL return exactly `'9007199254740993'` from `amount_minor::text`.

## Verification

- `pnpm db:reset` → 6 migrations apply.
- `pnpm db:test` → `Result: PASS`, with the file and test counts recorded.
- `pnpm lint && pnpm typecheck && pnpm test` → still green (SEC-24 script over the new SQL).
- MCP `get_advisors` after the push → security `[]`; performance has no WARN on B04 tables.
- **Proves an invariant by breaking it:** step 10 (a), (b) and (c), each restored.

## Risks and open questions

- **Storage policies in a migration:** Supabase owns the `storage` schema. Whether a migration may create policies on `storage.objects` and insert into `storage.buckets` is checked in step 1. If it can't, I stop and ask; I won't fall back to dashboard-only config.
- **A changed business timezone** wouldn't recompute old `business_date`s. Users can't change it (B03 grants), and a system change would need a backfill. Noted for B19.
- **Deferred triggers and the merge job (B16):** moving sources from a receipt row onto a statement row must happen in one transaction with the status change to `merged`. B16 must follow that order, so it goes in B16's plan.
- **Q16** (retention N) is still open, and L4 needs it before the pilot.

## Progress

- 2026-12-14 · session 14 · plan written and approved ("build now"). Steps 1–11 done. Stopped at step 12 until the user asked for the commit, push and PR; then PR #5 CI was green, and the plan is done.

## Result

**Shipped (local + Frankfurt project):** 4 migrations; 7 tables with RLS, plus the private `sources` bucket and its policy; 6 ledger trigger functions, 3 of them deferred constraint triggers; a DB audit trigger owned by `kitabo_definer`; the `books.psql` fixture; and 10 new pgTAP files (020–029).

**How it differed from the plan:**
- `seed_categories` is a plain invoker function with EXECUTE for `service_role` only, not a definer: the service role already bypasses RLS and holds the grants.
- §16.4 became "a customer refund can't be **confirmed** without a counterparty" (not "must be needs_review"), so rejected and merged refunds stay legal.
- The excerpt backstop refuses Ugandan mobile numbers (`(+256|0)7xxxxxxxx`) rather than any run of 9+ digits, which would also have refused provider references.
- A source state-machine trigger (flows §10) was added alongside the transaction one, because invariant 9 covers both.
- A 4th migration indexes 3 FKs, after the hosted advisor flagged them (user-approved).
- Users can't change a transaction's kind to or from `transfer`, because `transfer_group_id` isn't granted and the CHECK holds. Reclassifying a transfer is a system operation.

**Evidence:**
- `pnpm db:reset` → 7 migrations applied.
- `pnpm db:test` → `Files=18, Tests=592 … Result: PASS`.
- Break (a) proof trigger dropped → FAIL on exactly 025 #29. Break (b) `is_member()` → `true` → FAIL in all 8 B04 files (91 B04 assertions). Break (c) account FK dropped → FAIL on exactly 025 #36. Each restored → PASS.
- `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm test` → 39 passed; SEC-24 → 141 files OK.
- CI run 49280081557 on PR #5: `db` → `Files=18, Tests=592 … Result: PASS` ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49280081557/job/151620329327)); gitleaks, check, docker green.
- `db push --remote` ×2; `migration list --linked` → local = remote (7). MCP `get_advisors` security → `[]`; performance → INFO `unused_index` only.

**Not verified:** signed URLs and their expiry (Q29, B20); behaviour under a real bulk import (B09). `transaction_sources_business` is now redundant with `(business_id, transaction_id)`; drop it in a later migration.

**One-pass prompt:** "Build B04: books tables with composite `(business_id, id)` FKs; §16 invariants as CHECKs + BEFORE triggers (status edges, derived business_date, category kinds) + deferred constraint triggers (proof rows, transfer pairs); a definer audit trigger writing only changed columns with money as strings; a private bucket with a CASE-guarded folder policy; tests that force deferred checks with `set constraints all immediate` and always set them back; index every FK before pushing."

## What we learned

Deferred constraint triggers turn "a statement import is all or nothing" into a database guarantee, but they are invisible to tests unless they are forced. `set constraints all immediate` does that, and it sticks for the rest of the transaction, so one wrong expectation cascades into unrelated failures. Composite `(business_id, id)` foreign keys stop cross-tenant pointers even on service-role paths that bypass RLS: a cheap second wall behind `is_member()`.

## Next session

"Start B05 (packages/domain: money, dates, tax calculator). Load its context-map row, write plans/B05-…md, and stop for approval before writing code."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

`pnpm db:test` PASS 18 files / 592 tests; 3 breaks FAIL→PASS; Frankfurt push (7 migrations) + security advisors `[]` (s14); PR #5 CI `db` PASS 592 ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49280081557/job/151620329327))
