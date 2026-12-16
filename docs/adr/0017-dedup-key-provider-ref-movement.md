# ADR-0017: De-duplication key = account + provider ID + movement type

- **Status:** accepted 2026-12-16 (both choices approved by the user in session 37: this key, and review on an amount conflict)
- **Date:** 2026-12-16
- **Feature(s):** B16 (also B09–B11, B13, B20)
- **Deciders:** user + Claude session 37

## Context
- domain.md §7 and migration `20261214140002_b04_sources_and_transactions.sql` de-duplicate transactions on `unique(business_id, account_id, external_ref) where external_ref is not null`. A second row with the same ID is treated as the same event, and its sources are merged onto the first.
- Real SMS show that **one provider transaction ID can cover two real movements** (V76):
  - T12 + T13: money received (`in`), then the automatic MoMo Advance repayment taken from it (`out`), same ID;
  - T15 + T16: a merchant deduction (`out`), paid by drawing on MoMo Advance (`in`), same ID.

  Under today's index, T13 and T16 would be merged into T12 and T15 and lost: the books would be wrong, and nobody would be asked about it.
- The same problem comes back when B20 writes a movement with a fee as two rows (domain.md §4 worked example: `transfer out 200,000` + `fee out 3,500`, both from one statement line). Both rows carry the same ID and the same direction.
- The user set the rule in session 32: de-duplicate on provider + ID + message type, never on the ID alone (V76; [sessions.md](../history/sessions.md) s32). CLAUDE.md invariant 8 already states it and says B16 aligns the index and this ADR.
- "Message type" can't be the SMS pattern (`mtn_momo_received`, …): a forwarded SMS and the statement line for the same movement must still merge exactly (domain.md §7), and statement lines have no pattern. It has to be something every source can derive in the same way.
- The provider is a column of `accounts` (`account_provider`), and each transaction has one account, so `account_id` already fixes the provider. It is also narrower than the provider. When an owner moves money between two of their own MTN wallets, both legs carry the same ID, one on each account.
- Not covered here: **one own-account transfer can have two IDs** (A11 + T01, R16 + C03, R17 + C06, V76). That is pair linking through `transfer_group_id`, not a key, and the B16 plan covers it.

## Decision
A transaction with a provider ID is the same event as an existing one only if it has the same **account, ID, direction and leg**:

`unique(business_id, account_id, external_ref, direction, ref_leg) where external_ref is not null`

- `ref_leg` is a new column, `'main' | 'fee'`, not null, default `'main'`. A fee split out of a movement is `'fee'`. Everything else is `'main'`, including a charge that arrives on its own with its own ID.
- `direction` and `ref_leg` together are the "message type". Every source gets them the same way: an SMS from its pattern, a statement line from its column, a fee from the split. No provider wording is involved.
- Both are fixed once the row is inserted. A guard trigger rejects any change to `external_ref`, `direction` or `ref_leg`. A review may change `kind` and category, never the key.
- **Merging only when the amounts agree.** On a key conflict, sources are merged only if `amount_minor` and `currency` are equal too. If they differ, the new row is kept as `needs_review` with the signal `ref_conflict`, and the owner is asked. A real movement is never merged away silently.
- The line-fingerprint key for statement lines without an ID (domain.md §7) is unchanged. It already includes `direction`.

## Options considered
| Option | For | Against |
|---|---|---|
| A (chosen): account + ID + direction + `ref_leg` | Separates T12/T13, T15/T16 and main/fee rows; every source can derive it; one small column | If one ID ever covers two movements with the same direction and leg, the second is caught only by the amount check (→ review), not by the key |
| B: account + ID + SMS pattern ID | Keeps exactly what the SMS said | Statement lines have no pattern, so a forwarded SMS and its statement line would never merge (breaks domain.md §7) |
| C: account + ID + direction (no new column) | No schema change beyond the index | A movement and its fee share direction and ID, so the fee row would be merged into the movement |
| D: account + ID + `kind` | No new column | `kind` changes when the owner reviews a row, so the key would move after insert and could start to collide |
| E: provider column on `transactions` instead of `account_id` | Matches the wording "provider + ID" | Duplicates `accounts.provider`; merges the two legs of an own MTN→MTN transfer, which share an ID |
| F: keep the ID-only key | No change | Loses T13 and T16 today (V76) |
| G: ID-only key + a `-fee` suffix on split fees (domain.md §8 until now) | Already written down; no new column | Solves fees only, not T12/T13; `external_ref` stops being the provider's real ID |

## Consequences
- Good: no real movement is lost when two share an ID. A forwarded SMS and its statement line still merge exactly. Fees can be written as their own rows.
- Bad / accepted risks:
  - A migration on `transactions`: add `ref_leg`, drop and recreate the unique index, extend the guard. The table holds no owner data yet (pre-pilot), but the user approves it before it is pushed to Frankfurt (CLAUDE.md "Ask before").
  - Whether MTN and Airtel statements list T13/T16-style movements as separate lines with the same ID is unknown until we have samples (Q10). If they show them as one net line, the B09/B11 parser has to split it, or it goes to review.
  - The `-fee` suffix in domain.md §8 is dropped: a split fee keeps the real ID, with `ref_leg = 'fee'`.
- What would make us revisit this:
  - a real sample with one ID covering two movements with the same direction and leg;
  - a provider that reuses IDs across accounts in a way the account doesn't separate;
  - statements that net the movements together (Q10).

## Verification
- pgTAP (B16): T12/T13-shaped rows (same account and ID, `in` + `out`) both insert; a `main` + `fee` pair with the same ID and direction both insert; the same account, ID, direction and leg is rejected; a row on another account with the same ID inserts; updating `external_ref`, `direction` or `ref_leg` is rejected.
- Domain/unit tests (B16): the dedupe step merges an equal-amount conflict and sends an unequal-amount conflict to `needs_review` with `ref_conflict`; a forwarded SMS and the statement line for the same movement merge into one row.
- Break check: recreate the index without `direction` → the T12/T13 test fails; restore it → PASS.
- Local check against the real samples (git-ignored): T12–T13 and T15–T16 give 4 rows, not 2.
