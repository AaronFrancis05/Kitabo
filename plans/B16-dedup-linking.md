# B16 · De-duplication and linking

Status: done

**Request:** "Start B16 (de-duplication and linking): draft the ADR for the provider + ID + message type key (V76) first." then "yes, update invariant 8 and write the B16 plan"
**Builds on:** B04 (schema), B05 (domain), B07 (system SQL functions pattern), B13 (SMS extractor), B15 (categoriser, `own_transfer`, `multiple_duplicates`) · **Gate:** none (A passed) · **Branch:** `b16-dedup-linking`

## Goal

When the same money movement reaches Kitabo twice (a forwarded SMS and later the statement line, the same statement sent again, a receipt for a payment already on the statement), the owner sees it once, with all its proof attached. When one provider ID covers two real movements (V76: T12 + T13, T15 + T16) or a movement and its fee, both stay. When the owner moves money between their own wallets and each side has its own ID (A11 + T01, R16 + C03, R17 + C06), the two rows become one transfer pair, so nothing is counted as a cost or a sale. Whenever Kitabo isn't sure, it asks rather than merging.

## Out of scope

- The extraction write path that calls the planner and these SQL functions in one DB transaction: B20 (aip §2 step W).
- The owner answering "Which payment is this receipt for?" and the review UI: B21 / F08.
- Receipt extraction itself: B14 (blocked on Q11). B16 tests use invented receipt rows.
- Computing `line_fingerprint` hashes: whoever writes the row (B20). B16 gives the canonical input string only.
- Pushing migrations to Frankfurt without the user's yes (step 12 asks).

## Decisions

From ADR-0017 (accepted by the user in s37):
1. Key `unique(business_id, account_id, external_ref, direction, ref_leg) where external_ref is not null`; `ref_leg` = `main | fee`; `external_ref`, `direction` and `ref_leg` can't change after insert.
2. On a key match, merge only if `amount_minor` and `currency` are equal. Otherwise the new row is kept as `needs_review` with the hard rule `ref_conflict`.

Defaults picked here (change any at approval):
3. **Where the logic lives:** the matching is a pure planner in `packages/domain/src/dedupe.ts` (no I/O, ADR-0001). The multi-row writes are two SQL functions, because the API reaches Postgres through PostgREST and can't hold a transaction open (apps/api/src/db.ts): `merge_transaction` and `link_transfer`, `private.*` with thin `public.*` wrappers that only `service_role` may execute (the B07 job-function pattern). System paths pass `business_id` from the job row (invariant 1).
4. **`ref_leg` type:** a Postgres enum `public.txn_ref_leg`, like the other `txn_*` enums.
5. **Receipt ↔ statement match** follows domain.md §7 exactly: same amount (required), same account or receipt account unknown, |Δ business_date| ≤ 2 days, counterparty similarity ≥ 0.6 or equal counterparty hash. Similarity = shared tokens ÷ tokens of the longer name, after lowercasing, removing punctuation, dropping 1-letter tokens and the words `ltd limited co company enterprises enterprise`. Exactly one candidate → the receipt row is merged into the statement row and gets the `receipt_matched` value; several → hard rule `multiple_duplicates` (already in confidence.ts) and the owner is asked.
6. **Transfer linking (two IDs, one transfer):** an `out` row and an `in` row on two different own accounts, equal amount and currency, at least one already `kind = transfer` or `kind_hint = transfer`, and close in time: ≤ 15 minutes apart when both clocks are trusted; otherwise the same or the adjacent business date (AirtelCard clocks aren't trusted, Q37). Exactly one partner → linked as a pair with a new `transfer_group_id`, category `own_transfer`. Several → `multiple_duplicates`.
7. **Implied legs (domain.md §4):** if a transfer has no partner and its counter account resolves to exactly one other own account of that kind (B15's `counter_account`), the planner asks for an implied leg on it, marked `confidence_signals.implied_leg = true`, with the same source. If a real row later arrives on that account that matches the implied leg (same direction, amount, currency, time rule of decision 6), the implied leg is merged into the real row, which takes over the group. If the counter account doesn't resolve to exactly one account → `needs_review`.
8. **Batches:** the planner handles one source's rows in order and treats rows it already accepted in the batch as existing, so a statement that lists T12 and T13 gives 2 rows, and an SMS forwarded twice in one message gives 1.
9. **Idempotent SQL functions (invariant 8):** merging A into B again, or linking an already linked pair, is a no-op that returns the same result.
10. **No new confidence signal except `ref_conflict`.** `ref_conflict` is a hard rule (forces review), added to `HardRule` in `packages/ai/src/categorise/confidence.ts` and to aip §7.3. Weights are unchanged.

## Context

- Invariants touched: 1 (tenant: functions take `business_id` and check both rows), 5 (sources move with a merge; merged rows exempt), 6 (transfer pairs), 7 (`ref_conflict`, `multiple_duplicates` force review), 8 (key, idempotent functions), 9 (only `needs_review|confirmed → merged`), 3 (amounts compared as bigint).
- ADRs: [0017](../docs/adr/0017-dedup-key-provider-ref-movement.md), 0001 (domain is pure), 0003/B07 (system SQL functions), 0004 (RLS; system path uses the secret key), 0010 (confidence).
- Doc sections: dom §4 (transfers, implied leg), §6, §7, §8 (fee split), §16.2, §16.5, §16.6; flo §9 (transaction state machine); aip §2, §7.2 (`receipt_matched`), §7.3.
- Facts: V76 (one ID two movements; two IDs one transfer), Q37 (AirtelCard clock), Q10 (statement samples), Q35.
- Code read: `supabase/migrations/20261214140002_b04_sources_and_transactions.sql` (`transactions`, index `transactions_external_ref`, `private.transactions_guard`, the deferred pair trigger ~line 290, `transaction_sources` PK, RLS ~line 416); `supabase/migrations/20261214180002_b07_queues.sql` (private + public wrapper + grants pattern); `packages/domain/src/ledger.ts` (`checkTransferPair`, `Direction`, `Kind`); `packages/ai/src/categorise/types.ts` (`CategoriseRow`: `external_ref`, `kind_hint`, `counterparty_key`, `account_id`), `confidence.ts` (`HardRule`, `multiple_duplicates`); `packages/ai/src/categorise/rules.ts` (`OWN_TRANSFER`, `counter_account`); `packages/country-packs/ug/categories.json` (`own_transfer`).
- Supabase: check `search_docs` for "unique index" / "enum" only if a migration step fails.

## Design

- **Principle:** the database key is the backstop and the planner is the judge. The key makes a true duplicate impossible to store twice; the planner decides merge, link or ask, and anything uncertain becomes a question, never a silent merge.
- **Data:**
  - Migration `20261216100001_b16_dedup_key.sql`: `create type public.txn_ref_leg as enum ('main','fee')`; `alter table public.transactions add column ref_leg public.txn_ref_leg not null default 'main'`; drop `transactions_external_ref` and recreate it on `(business_id, account_id, external_ref, direction, ref_leg) where external_ref is not null`; extend `private.transactions_guard`: on UPDATE, a change to `external_ref`, `direction` or `ref_leg` raises `23514`.
  - Migration `20261216100002_b16_merge_link.sql`:
    - `private.merge_transaction(p_business uuid, p_from uuid, p_into uuid) returns uuid`: both rows in `p_business`; neither merged (except: `p_from` already merged into `p_into` → return `p_into`); `p_from <> p_into`; same `amount_minor`, `currency`, `direction` (else raise); copies `transaction_sources` onto `p_into` (on conflict do nothing) and deletes them from `p_from`; if `p_from` is in a transfer group and `p_into` isn't, `p_into` takes over the group, `kind = transfer`, category `own_transfer`; then `p_from` → `status = merged`, `merged_into_id = p_into`. The deferred pair and source triggers check the end state.
    - `private.link_transfer(p_business uuid, p_out uuid, p_in uuid) returns uuid`: both in `p_business`, not merged, `out`/`in`, different accounts, equal amount and currency, neither in another group (already the same group → return it); sets one new `transfer_group_id`, `kind = transfer` and the business's `own_transfer` category on both.
    - `public.*` wrappers; `revoke execute … from public, anon, authenticated`; `grant execute … to service_role`.
  - RLS: unchanged. pgTAP: `060_dedup_key.test.sql`, `061_merge_link.test.sql` (cases in steps 1–2), including the 4 roles × execute denied, and another tenant's row rejected.
- **Contracts:** none (no HTTP route).
- **Flow (as B20 will call it):** extract → categorise → **plan** (pure: load the business's rows for the accounts, refs and dates involved, then `planBatch`) → in one DB call [transaction]: insert new rows, attach sources to matched rows, call `merge_transaction` / `link_transfer` → confidence. No [network call] or [queue] in B16 itself.
- **Planner API (`packages/domain/src/dedupe.ts`):**
  - types `DedupeRow` (id or batch ref, account_id, external_ref, direction, ref_leg, amount_minor, currency, occurred_at, time_trusted, business_date, line_fingerprint, kind, kind_hint, status, counterparty_key, counterparty_name, source_kind, implied_leg, transfer_group_id) and `OwnAccount` (id, kind, provider);
  - `refKey(row)`; `fingerprintInput(occurred_at, amount_minor, direction, balance_after_minor)` (the canonical string, dom §7);
  - `exactMatch(row, existing)` → `insert | attach_to(id) | review_ref_conflict(id)`; by ref key, else by fingerprint;
  - `nameSimilarity(a, b)`, `receiptMatch(row, existing)` → `none | merge_into(id) | ask(ids)`;
  - `transferMatch(row, existing, ownAccounts)` → `none | link(id) | replace_implied(id) | ask(ids) | implied_leg(account_id) | review`;
  - `planBatch(rows, existing, ownAccounts)` → one action list, in order.
- **Invariants:** 1 holds because both functions take `p_business` and check every row against it, and only `service_role` can run them; 3 because amounts are compared as `bigint`; 5 because sources are moved before the row becomes `merged` and the deferred trigger checks the end state; 6 because `link_transfer` writes both legs in one call and the pair trigger checks it; 7 because conflicts and ambiguity become hard rules; 8 because of the key, the immutability guard and idempotent functions; 9 because the guard already allows only `needs_review|confirmed → merged`.
- **Failure modes:** a function raises → the whole B20 transaction rolls back, the job retries (B07), and on repeat failure goes to the DLQ. A crash after commit → re-running is a no-op (decision 9; the key rejects the re-insert, the planner sees the existing row and attaches). Two jobs racing on the same ID → the second insert hits the unique index (`23505`), and B20 re-plans once.
- **Trade-offs:** chosen: pure planner + small SQL functions. Rejected: one big `ingest_transactions` SQL function doing matching in PL/pgSQL. It would be atomic for free but untestable with the domain test suite, and fuzzy name matching in SQL is awkward. The cost is that B20 must call the functions inside its own write function.

## Cost

No AI calls and no WhatsApp sends. Session cap: USD 0.

## Steps

- [x] 1. Migration `b16_dedup_key` + `060_dedup_key.test.sql`: T12/T13-shaped rows (same account and ID, in + out) both insert; main + fee with same ID and direction both insert; same account + ID + direction + leg rejected (`23505`); same ID on another account inserts; UPDATE of `external_ref`, `direction`, `ref_leg` rejected; default `ref_leg = main`. (check: `pnpm db:test` all PASS, old 736 + new)
- [x] 2. Migration `b16_merge_link` + `061_merge_link.test.sql`: merge moves sources and sets `merged`; merge again is a no-op; amount, currency or direction mismatch raises; other-tenant row raises; merged row can't be a target; group take-over keeps the pair valid; link sets group, kind and `own_transfer` on both; link again no-op; same-account link raises; owner/staff/accountant/sacco_viewer can't execute either wrapper. (check: `pnpm db:test` PASS)
- [x] 3. `dedupe.ts` types, `refKey`, `fingerprintInput`, `exactMatch` + tests (T12/T13, T15/T16, main + fee, forwarded SMS + statement line, amount conflict → review). (check: `pnpm --filter @kitabo/domain test` PASS)
- [x] 4. `nameSimilarity`, `receiptMatch` + tests (0, 1, 2 candidates; account unknown; date edge at 2 and 3 days; hash equal with names different). (check: domain tests PASS)
- [x] 5. `transferMatch` incl. implied legs + tests (A11 + T01-shaped invented rows; 15-min edge; untrusted clock → adjacent date; 2 partners → ask; no partner → implied leg / review; real row replaces implied). (check: domain tests PASS)
- [x] 6. `planBatch` + tests (order; in-batch duplicate; in-batch T12 + T13; mixed statement + SMS batch). Export from `packages/domain/src/index.ts`. (check: domain tests PASS, `pnpm typecheck` 0)
- [x] 7. `ref_conflict` hard rule in `packages/ai/src/categorise/confidence.ts` + test; aip §7.3 line. (check: `pnpm --filter @kitabo/ai test` PASS)
- [x] 8. Local sample test `packages/ai/test/dedupe-samples.local.test.ts` (skips without the git-ignored samples, like `sms-samples.local.test.ts`): T12–T13 and T15–T16 → 4 inserts; A11 + T01, R16 + C03, R17 + C06 → 3 links. (check: local PASS; CI skip)
- [x] 9. Breaks: (a) recreate the index without `direction` → step 1's T12/T13 pgTAP FAILs; (b) remove the amount check in `exactMatch` → unit FAIL; restore both → PASS. (check: the FAIL and PASS counts)
- [x] 10. Full checks: `pnpm lint && pnpm typecheck && pnpm test`; `pnpm db:test`; `pnpm test:api-db`; api bundle builds; docker `/health` 200. (check: all green)
- [x] 11. Docs: dom §7 as built (transfer linking, implied legs, batch rule), aip §2 (planner placement) and §7.3; context-map B16 row (cite ADR-0017, not "provider + ID + message type"); clear the ADR-0017 open conflict in docs/adr/README.md; facts Q-row if the samples raise one. (check: `grep` for the old key text in docs returns only history)
- [x] 12. Ask the user, then push the two migrations to Frankfurt and run security advisors. (check: migration list shows both; advisors no new WARN)
- [x] 13. Close-out: Result, What we learned, Next session; memory.md; sessions.md. (check: plan `done` with evidence)

## Files

- Create: `supabase/migrations/20261216100001_b16_dedup_key.sql`, `supabase/migrations/20261216100002_b16_merge_link.sql`, `supabase/tests/database/060_dedup_key.test.sql`, `supabase/tests/database/061_merge_link.test.sql`, `packages/domain/src/dedupe.ts`, `packages/domain/test/dedupe.test.ts`, `packages/ai/test/dedupe-samples.local.test.ts`
- Change: `packages/domain/src/index.ts`, `packages/ai/src/categorise/confidence.ts` (+ its test), `docs/architecture/domain.md`, `docs/architecture/ai-pipeline.md`, `docs/context-map.md`, `docs/adr/README.md`, `memory.md`, `docs/history/sessions.md`

## Acceptance criteria

- WHEN two rows on one account share a provider ID but differ in direction or `ref_leg`, KITABO SHALL store both.
- WHEN a row matches an existing row's key with the same amount and currency, KITABO SHALL attach its sources to the existing row and create no new row.
- WHEN a row matches an existing row's key with a different amount or currency, KITABO SHALL keep it as `needs_review` with `ref_conflict`.
- WHEN a receipt row has exactly one statement candidate under domain.md §7, KITABO SHALL merge the receipt into it; WHEN it has several, KITABO SHALL ask the owner.
- WHEN an `out` on one own account and an `in` on another have exactly one partner under decision 6, KITABO SHALL make them one transfer pair with category `own_transfer`.
- WHEN a merge or link is run twice, KITABO SHALL leave the data as after the first run.
- WHEN any role other than `service_role` calls `merge_transaction` or `link_transfer`, KITABO SHALL refuse.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, test count up from 1,019.
- `pnpm db:test` → PASS, 24 files (22 + 2).
- `pnpm test:api-db` → 14/14; api bundle builds; docker `/health` 200.
- **Proves an invariant by breaking it:** step 9 (a): rebuild the index without `direction` → the T12/T13 pgTAP case FAILs (invariant 8); (b): drop the amount check → the conflict unit test FAILs. Restore → PASS.

## Risks and open questions

- Whether MTN/Airtel statements list T13/T16-style movements as separate lines with the same ID, or net them (Q10). If netted, B09/B11 must split or send to review.
- Making `direction` immutable means an owner can't correct a misread direction in place; it becomes reject + re-enter. Fine for v1; B21 may need a "flip direction" action that creates a new row.
- Decisions 5–6 thresholds (0.6 similarity, 15 minutes, adjacent date) are starting values with few real samples (6 transfer pairs). Revisit with B09–B11 statements.
- Two MoMo wallets of the same provider and kind make implied-leg resolution ambiguous → review (decision 7), by design.

## Progress

- 2026-12-16 · session 37 · ADR-0017 accepted; invariant 8 rewritten; plan written, status `review`.
- 2026-12-16 · session 38 · step 12 with the user's yes: `db push --remote` applied both migrations; `migration list --linked` local = remote (14); advisors: security INFO only (3 pre-existing `private` deny-all tables), performance INFO `unused_index` only. Step 13 closed out.
- 2026-12-16 · session 38 · approved by "build"; steps 1–11 done locally (evidence in memory.md B16 row). Deviations: the functions are SECURITY INVOKER (service_role already has the table rights; no definer needed); a ref-conflict row is planned with `external_ref = null` (the key holds the other row), its ID and `conflict_with` go in `confidence_signals`; receipt matching also runs the other way (`absorb`: a statement row arriving after its receipt); the currency-mismatch merge case isn't in pgTAP (the guard allows one currency per business), it is a unit test; the domain package has no `test` script, so its check is `npx vitest run` in `packages/domain` (and `pnpm test`).

## Result

B16 is built. A provider ID is the same event only on the same account, direction and leg (ADR-0017), enforced by a unique index plus a guard that freezes the key columns. `packages/domain/src/dedupe.ts` plans each batch: attach to an exact match, keep a ref conflict for review, merge a receipt into its statement row (or absorb a receipt that came first), link two own-account rows into one transfer, create or replace implied legs, and ask when there is more than one candidate. `merge_transaction` and `link_transfer` do the multi-row writes atomically and idempotently, for service_role only. Evidence: memory.md B16 row; migrations live on Frankfurt (s38).

## What we learned

- The ADR said a conflicting row is "kept", but the unique key forbids a second row with that key: the planner stores it with `external_ref = null` and keeps the ID in `confidence_signals`. Write the storage consequence into an ADR, not just the behaviour.
- The dedupe functions need no definer: service_role already has the table rights, so SECURITY INVOKER plus grants is the smaller surface.
- On the real samples the V76 premise holds: T12/T13 and T15/T16 share IDs; the three own-account pairs link on the date rule alone (SMS times are never trusted).
- Freezing the key columns broke an older test that updated `external_ref`: key tests must insert rows.

## Next session

`Commit B16 on b16-dedup-linking and open the PR; then start B17 (eval harness + CI gate).`

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

[ADR-0017](../docs/adr/0017-dedup-key-provider-ref-movement.md) accepted (s37); steps 1–11 (s38): `pnpm db:test` 24 files / 776 PASS (local); `pnpm test` 70 / 1,056; lint + typecheck 0; `pnpm test:api-db` 14/14; bundle 0; docker `/health` 200; local samples 4/4 + 3/3; breaks (a) 1, (b) 2 FAIL → PASS; Frankfurt push, local = remote (14), advisors INFO only (s38); commit `f4f0418`, PR #17 CI green (run 49726706818), merged `29dcbb9` (s39)
