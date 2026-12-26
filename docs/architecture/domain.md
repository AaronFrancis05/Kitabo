# Domain and ledger (A2)

> Status: **approved at Gate A (2026-12-14)**. This is the spec that B03–B05, B15, B16 and B25 are built and tested against. Anything marked **(Qn)** depends on an open question in [facts.md](../facts.md).

## 1. Principles
1. **Cash-basis, single-entry ledger with wallet accounts.**
   - Every transaction moves money in or out of one *account* (an MTN MoMo wallet, an Airtel Money wallet, cash or a bank account). Its *kind* says what it means for profit.
   - Shop owners think in cash, and the evidence (statements, receipts) is cash movements.
   - The model still maps 1:1 onto double-entry (account ↔ category), so an accountant export stays possible later.
2. **Money is an integer.** `amount_minor bigint` holds minor units (UGX has 0 decimals, so 1 shilling = 1). `currency char(3)`.
   - `amount_minor` is always **> 0**; `direction` carries the sign.
   - v1 accepts UGX only. The column exists for later country packs.
3. **Time:** store `occurred_at timestamptz` in UTC. `business_date date` is derived in the business's timezone (`Africa/Kampala`, UTC+3, no DST) and is what reports group by.
4. **Every number has proof.** A transaction is never created without at least one `transaction_sources` row pointing at the file, message, page, line or crop it came from.
5. **The machine proposes, the owner decides.** Anything below confidence 0.8 goes to `needs_review`, and the owner is asked.

## 2. Tenancy and roles
- `businesses` is the tenant. Every business-owned row carries `business_id`, and RLS checks `is_member(business_id, roles[])`.
- A person (`profiles`, 1:1 with `auth.users`, keyed by phone) can belong to several businesses through `memberships(role)`. The v1 UX assumes one business per person. If a phone belongs to several, the bot asks which one, using list buttons.

| Capability | owner | staff | accountant | sacco_viewer |
|---|---|---|---|---|
| Send documents and capture transactions (WhatsApp/web) | ✓ | ✓ | ✓ | — |
| See transactions and their proof | ✓ | ✓ | ✓ | — |
| Answer the review queue and correct categories | ✓ | ✓ (own captures only) | ✓ | — |
| See reports and the tax estimate | ✓ | — | ✓ | — |
| Generate the loan pack and create or revoke share links | ✓ | — | — | — |
| Manage the team, billing, deletion and consents | ✓ | — | — | — |

- **A lender is never a member** ([ADR-0026](../adr/0026-lenders-by-link-only.md)). Every lender gets a share link (§11). `sacco_viewer` stays in the database enum but is never given to anyone: no invitation may offer or accept it.
- Exactly one `owner` per business. Transferring ownership is an audited admin action, out of scope for v1.
- **Deleting** ([ADR-0027](../adr/0027-delete-data-and-delete-account.md)): "Delete my data" removes the shop and keeps the owner's sign-in account; "Delete my account" removes both. A staff member or accountant who deletes their account leaves the shop's books in place, without their name.

## 3. Accounts (wallets)
`accounts(id, business_id, kind, provider, display_name, msisdn_hash, msisdn_masked, currency, opening_balance_minor, opening_balance_date, archived_at)`

- `kind`: `mobile_money | cash | bank`. `provider`: `mtn_momo | airtel_money | null`.
- During onboarding, a business gets one `cash` account plus one account per wallet the owner registers.
- The first **reconciled** statement for a wallet sets the opening balance: the balance before its first line becomes `opening_balance_minor`, and its date becomes `opening_balance_date`. An older reconciled statement that arrives later moves both back. Built in B25. A statement read before then set nothing; sent again, its stored lines set the start (Q110, `private.statement_start_set`), with no new payment, no AI and no password. The earliest start wins, even across a gap between statements, so balances after the gap are hidden until the missing statement comes (Q111).
- A wallet with no opening balance has no computed balance. `cash` never gets one from a statement. Reports then show what moved and "Starting balance not known", never a made-up figure.
- **Computed balance** = opening + Σ in − Σ out over `confirmed` and `needs_review` transactions dated on or after the opening date. `rejected` and `merged` are excluded.
- Each statement line stores `balance_after_minor`, which is used for reconciliation (§8).

## 4. Transaction kinds
`direction` is `in | out`, relative to the account.

| kind | Normal direction | Reversed direction means | P&L effect | Counts as turnover (tax) | Cash-flow section |
|---|---|---|---|---|---|
| `sale` | in | out = refund to a customer (cuts sales) | + income | ✓ (net of refunds) | operating |
| `other_income` | in | — (not allowed) | + income | ✗ **(Q1)** | operating |
| `stock_purchase` | out | in = refund from a supplier | − cost of goods (cash basis) | ✗ | operating |
| `expense` | out | in = refund | − expense | ✗ | operating |
| `fee` | out | in = fee reversal | − expense (financial charges) | ✗ | operating |
| `transfer` | out + in pair | — | none | ✗ | none (nets to 0) |
| `drawing` | out | — | none (owner's money) | ✗ | financing |
| `capital_in` | in | — | none | ✗ | financing |
| `loan_in` | in | — | none | ✗ | financing |
| `loan_repayment` | out | — | none (principal only; interest is a separate `expense` line, category "Loan interest") | ✗ | financing |

Rules:
- A transaction with a reversed direction is allowed for `sale`, `stock_purchase`, `expense` and `fee`. It always gets a confidence penalty, so the owner confirms the first one from each counterparty.
- **Transfers** come in pairs that share a `transfer_group_id`: one `out` on account A and one `in` on account B, with equal `amount_minor` and `currency`. A transfer with only one leg (for example, the cash side never recorded) is created as a pair by the system. Owners rarely record cash movements, so the cash leg is implied.
- **Cash basis:** stock purchases are costed when paid. v1 has no inventory valuation, and gross margin is labelled "approximate (cash basis)".

### Worked examples (each becomes a domain test in B05)
| Event (MTN statement line) | Rows created |
|---|---|
| Customer pays 25,000 by MoMo | `sale in 25,000` on MTN |
| Owner withdraws 200,000 at an agent; fee 3,500 | `transfer out 200,000` MTN + `transfer in 200,000` cash (same group); `fee out 3,500` MTN, category "Mobile money charges" |
| Owner sends 150,000 to a supplier | `stock_purchase out 150,000` MTN, counterparty = supplier (category from rules or the model) |
| Buys 10,000 airtime for the shop phone | `expense out 10,000` MTN, category "Communication" |
| Pays school fees 400,000 from the business wallet | `drawing out 400,000` MTN (the model proposes; the owner confirms) |
| SACCO loan disbursed 2,000,000 | `loan_in in 2,000,000` MTN |
| Loan instalment 220,000 = 200,000 principal + 20,000 interest | `loan_repayment out 200,000` + `expense out 20,000` (category "Loan interest"). The split comes from the owner or the loan schedule. If unknown, the whole amount is `loan_repayment`, `needs_review` |
| Sends 50,000 from MTN to the owner's own Airtel | `transfer out 50,000` MTN + `transfer in 50,000` Airtel. The Airtel leg is linked when the Airtel statement arrives (dedupe §7) |
| Unknown incoming P2P transfer of 80,000 | `sale in 80,000` (default guess) with confidence below 0.8, so `needs_review`: "Was this a sale, a loan, or your own money?" |

## 5. Transaction lifecycle
`status`: `needs_review → confirmed | rejected`; `confirmed → needs_review` (the owner reopens it); any status → `merged` (absorbed into a duplicate, §7). The state machine diagram is in [flows.md](flows.md).

- Created as `confirmed` only when confidence ≥ 0.8 **and** no hard rule forces review. Hard rules:
  - the first transaction ever from a new counterparty above UGX 500,000;
  - a reversed direction;
  - any `drawing`, `capital_in` or `loan_*` the owner hasn't seen before.
- Edits never overwrite silently. Every change writes `audit_log(actor, action, before, after)`.
- `merged` rows keep `merged_into_id` and are excluded from every total. They are kept so the proof trail stays intact.

## 6. Sources and provenance
- `sources(id, business_id, kind, storage_path, sha256, mime, bytes, status, received_via, inbound_message_id, retention_delete_after, parsed_at, error)`
  - `kind`: `momo_statement | airtel_statement | bank_statement | receipt_image | voice_note | text_message | sms_forward | manual_web`.
  - `status`: the state machine in [flows.md](flows.md) §10 (`received`, `stored`, `duplicate`, `needs_password`, `extracting`, `extracted`, `failed`, `purged`). Encrypted PDF statements go to `needs_password`, and the bot asks for the password once. The password is **never stored**: it is used in memory, then discarded.
- `transaction_sources(transaction_id, source_id, locator jsonb)`. `locator` is one of:
  - `{page, line}` for a statement;
  - `{bbox:[x,y,w,h], page}` for an image, normalised 0–1;
  - `{start_ms, end_ms}` for voice;
  - `{char_start, char_end}` for text.
- A transaction can have several sources (statement line + receipt + voice note), which powers "proof behind every number".
- **Retention:** raw statement files are deleted `N` days after `extracted` (config default 30, **set before pilot**). The transaction rows, the locator and a 1-line text excerpt are kept. Receipt crops are kept as long as the transaction exists, because they are the proof the owner sees.

## 7. De-duplication keys
| Level | Key | On conflict |
|---|---|---|
| Inbound WhatsApp message | `unique(wa_message_id)` | ignore (the webhook replayed it) |
| Source file | `unique(business_id, sha256)` | reply "Already have this statement (received 3 Dec)". No new rows |
| Transaction with a provider ref | `unique(business_id, account_id, external_ref, direction, ref_leg)` where `external_ref` is not null; `ref_leg` = `main` \| `fee` ([ADR-0017](../adr/0017-dedup-key-provider-ref-movement.md); one ID can be two movements, V76) | merge sources onto the existing row if `amount_minor` and `currency` are equal; otherwise keep the new row as `needs_review` with `ref_conflict` |
| Statement line without a ref | `unique(business_id, account_id, line_fingerprint)`, fingerprint = sha256(`occurred_at`, `amount_minor`, `direction`, `balance_after_minor`) | merge sources |
| Receipt ↔ statement line | fuzzy, see below | auto-merge if there's exactly 1 candidate, otherwise ask |

- `external_ref` is the provider's Financial Transaction ID **(Q10: confirm the field name per provider)**. A forwarded MoMo SMS carries the same ID as the statement line, so the two merge exactly.
- The fuzzy match runs when a receipt- or voice-derived transaction and a statement transaction could be the same event. A candidate must have:
  - the same `amount_minor` (required);
  - the same account, or the receipt's account unknown;
  - |Δ business_date| ≤ 2 days;
  - counterparty similarity ≥ 0.6: token overlap on normalised names, or equal phone HMAC.
- With exactly one candidate, the **statement row wins** (it has a ref and a balance). The receipt row becomes `merged`, and its sources move to the statement row. The match adds the signal `receipt_matched`.
- With several candidates, the owner gets a list message: "Which payment is this receipt for?"

**As built (B16).** The pure planner `packages/domain/src/dedupe.ts` decides; two SQL functions write (`merge_transaction`, `link_transfer`, service_role only, both idempotent).
- **Ref conflict:** the key holds the stored row, so the new row is stored with `external_ref = null`, as `needs_review` with hard rule `ref_conflict`; the provider ID and the other row's id go in `confidence_signals`. A match on a merged row attaches to the row it was merged into.
- **Receipt match:** counterparty similarity = shared tokens ÷ tokens of the longer name (lowercased, punctuation removed, 1-letter tokens and `ltd limited co company enterprises enterprise` dropped). It runs both ways: a statement or SMS row that arrives after its receipt absorbs the stored receipt row.
- **Two IDs, one transfer (V76):** an `out` and an `in` on two different own accounts, equal amount and currency, at least one of them `kind = transfer` or `kind_hint = transfer`, and ≤ 15 minutes apart when both clocks are trusted, else on the same or the adjacent business date (Q37). Exactly one partner → `link_transfer` (one group, category `own_transfer`); several → `multiple_duplicates`.
- **Implied legs (§4):** a transfer with no partner whose `counter_account` matches exactly one other own account of that kind gets an implied leg there (`confidence_signals.implied_leg = true`, same source). Otherwise → `needs_review`. A real row that later matches the implied leg (same account, direction, amount, time rule) replaces it: `merge_transaction(implied → real)`, and the real row takes over the group.
- **Batches:** a source's rows are planned in order, and rows accepted earlier in the batch count as stored, so one statement listing T12 and T13 gives 2 rows and an SMS forwarded twice gives 1.
- `line_fingerprint` = sha256 of `fingerprintInput()`: `v1|<occurred_at as UTC ISO ms>|<amount_minor>|<direction>|<balance_after_minor or empty>`.

## 8. Statement reconciliation
For a statement covering [from, to] with an opening balance O, a closing balance C and lines L₁…Lₙ:
1. **Running check:** for each line i, `balance_before_i ± amount_i = balance_after_i`, where `balance_before_1 = O` and `balance_before_i = balance_after_(i-1)`.
2. **Total check:** O + Σ in − Σ out = C.
3. **Continuity check:** if earlier statements exist for the account, O = the last known `balance_after` at or before `from` (gaps flagged, not errors).

Outcome:
- If every check passes, all lines get the signal `balance_reconciled` (+ confidence).
- If any check fails, the **whole statement** is flagged `reconciliation_failed`: every line goes to `needs_review`, and the owner is told plainly ("Your MTN statement doesn't add up between 3 and 5 March. Can you resend it?"). Never accept silently.
- Fees that providers print on separate lines are their own `fee` rows. Fees embedded in a line (amount + fee in one row) are split into two rows with the same `external_ref`, the fee row with `ref_leg = 'fee'` (ADR-0017).

## 9. Categories, rules and counterparties
- `categories` are seeded from `country-packs/ug/categories.json` (stable `code`, display names in English and Luganda, the allowed `kind`s). A business can add custom categories; codes are never reused.
- `categorization_rules(business_id, priority, match jsonb, set_kind, set_category_id, created_from_correction_id, hits, last_hit_at)`. `match` can use `counterparty_hash`, `description_regex` (bounded, compiled with a timeout-safe engine), `amount_range`, `account_id` and `provider_txn_type`.
- **Order:** business rules (by priority) → country-pack rules → model → default.
  - Whichever stage decides records its name in `confidence_signals.category_source`.
- **Learning** ([ADR-0019](../adr/0019-review-loop-confirm-guess-rules-on-yes.md)): after the owner's 2nd answer (confirmed or changed) ending in the same kind + category for the same counterparty, the system offers "Always put payments to Mukasa Traders under Stock?". It creates a rule only if the owner says yes; a no is recorded and never asked again. Each answer is a `corrections` row.
- `counterparties(business_id, display_name, phone_hash, phone_masked, kind_hint)`.
  - `phone_hash = HMAC-SHA256(pepper, E.164 phone)`. The pepper is in Vault or env, never in the database.
  - The raw phone number is never stored.

## 10. Reports
- **P&L for a period:** Sales = Σ `sale` in − Σ `sale` out (refunds). Other income = Σ `other_income`. Costs = Σ `stock_purchase` + `expense` + `fee`, net of reversed-direction refunds. Profit = Sales + Other income − Costs.
- **Cash flow for a period**, per account and in total: opening balance, operating (P&L kinds), financing (`drawing`, `capital_in`, `loan_*`), transfers (shown per account; they net to 0 in the total), closing balance.
- **Inclusion:** only `confirmed` rows count. A report shows "N items still need your answer (UGX X)" if any `needs_review` rows fall in the period. Those items aren't silently included.
- **Waiting rows in the cash flow:** `needs_review` rows get their own lines, "waiting, money in" and "waiting, money out", so that opening + operating + financing + transfers + waiting in − waiting out = closing (§3 counts them in the balance). They stay out of the profit.
- **A balance is shown only if it can be trusted:** the wallet has an opening balance, and Kitabo's running balance equals the last one printed on its statement. If they differ, a statement is probably missing: the report says so and hides the balance. The total shows balances only when every wallet has one.
- `reports` rows are **snapshots, checked when asked for** ([ADR-0051](../adr/0051-monthly-report-snapshots-and-comment.md)): `figures jsonb`, `inputs_hash`, `domain_version`, `layout_version` and `generated_at`. Each request works out the figures again and hashes them. The same hash serves the stored PDF; a different one makes a new row, and the old row stays. Nothing marks a row `stale`. A shared loan pack keeps its original snapshot, since that's what the lender saw.
- The **monthly report** (B25) holds the P&L and the cash flow of one month in one PDF, so its `type` is `monthly`.

## 11. Loan pack and share links
- A loan pack is a report bundle: 6 or 12 months of P&L and cash flow, the reconciliation status per month, and the tax estimate, generated as a PDF snapshot.
- `share_links`:
  - `token_hash` (sha256 of a 32-byte random token; only the hash is stored);
  - `report_id`, `recipient_label`, `recipient_email` (nullable; used only for the deletion notice, SEC-49), `expires_at` (default 14 days, max 90), `revoked_at`, `max_views` (nullable), `created_by`, `consent_id`.
- `share_link_access(share_link_id, at, ip_hash, user_agent_family, outcome)`, where `outcome` is `ok | expired | revoked | not_found | rate_limited`.
- The PDF watermark carries the recipient label, the date and the link ID. The page is `noindex` and never cached.
- A revoked or expired link returns **410 Gone** with a neutral page.

## 12. Tax estimate (Uganda presumptive tax). **All figures come from the source PDF (Q1, Q2, Q3)**
Rules live in `country-packs/ug/tax.json`, dated by when each rule applies:
```json
{ "regime": "presumptive", "effective_from": "YYYY-07-01", "source": "<URA url>", "checked": "YYYY-MM-DD",
  "currency": "UGX", "fiscal_year_start": "07-01", "ceiling_minor": 150000000,
  "with_records":    [ {"over": 0, "upto": 10000000, "base": 0, "rate_bp": 0},
                       {"over": 10000000, "upto": 30000000, "base": 0, "rate_bp": 40},
                       {"over": 30000000, "upto": 50000000, "base": 80000, "rate_bp": 50},
                       {"over": 50000000, "upto": 80000000, "base": 180000, "rate_bp": 60},
                       {"over": 80000000, "upto": 150000000, "base": 360000, "rate_bp": 70} ],
  "without_records": [ {"over": 0, "upto": 10000000, "amount": 0},
                       {"over": 10000000, "upto": 30000000, "amount": 80000},
                       {"over": 30000000, "upto": 50000000, "amount": 200000},
                       {"over": 50000000, "upto": 80000000, "amount": 400000},
                       {"over": 80000000, "upto": 150000000, "amount": 900000} ]
  }
```
- **Band selection:** turnover T falls in the band where `over < T ≤ upto` (assumed; Q2).
- **With records:** `tax = base + round_half_up((T − over) × rate_bp / 10000)`, computed in bigint as `(x × bp + 5000) / 10000` (Q3).
- **Above the ceiling** (T > 150M): no figure. Show "Above the presumptive limit. Talk to an accountant."
- **Turnover** = net `sale` amounts in the fiscal year (other income is excluded until Q1 confirms it).
- **Annualised projection:** `T_proj = T_to_date × fy_days ÷ days_elapsed`.
  - `fy_days` is 365 or 366 for the FY.
  - `days_elapsed` counts inclusively from the later of 1 July and the business's first transaction date, up to the as-of business date.
  - With fewer than 30 days elapsed, show "Too early to estimate" instead of a number.
  - How a business that started mid-year is treated is **(Q15)**.
- **Output** (`tax_estimates` snapshot): T_to_date, T_proj, band, with_records, without_records, saving, rule version and source URL. Always labelled **"Estimate, not tax advice."**

**Test table** (B05 must pass all of these; they also check the bands are continuous):

| T (UGX) | With records | Without records | Note |
|---|---|---|---|
| 10,000,000 | 0 | 0 | upper edge of nil band |
| 10,000,001 | 0 | 80,000 | 0.4% × 1 rounds to 0 |
| 30,000,000 | 80,000 | 80,000 | continuity: 0.4% × 20M |
| 40,000,000 | 130,000 | 200,000 | PDF example: saves 70,000 |
| 50,000,000 | 180,000 | 200,000 | continuity |
| 80,000,000 | 360,000 | 400,000 | continuity |
| 100,000,000 | 500,000 | 900,000 | |
| 120,000,000 | 640,000 | 900,000 | PDF example |
| 150,000,000 | 850,000 | 900,000 | ceiling |
| 150,000,001 | — | — | out of regime |

## 13. Subscriptions and payments
- `subscriptions(business_id, plan, status, trial_ends_at, current_period_end, grace_ends_at, canceled_at)`. The status machine (`trialing → active → past_due → grace → expired`, plus `canceled`) is in [flows.md](flows.md).
- `payments(subscription_id, provider, provider_ref, amount_minor, currency, status, requested_at, callback_at, verified_at, verified_by)`. `status` is `pending → verified | failed`, and **only `verified_at` counts**.
- During the pilot an admin marks a payment paid by hand (`verified_by = admin`, audited).
- While a subscription is `expired`, the bot still answers "delete my data" and "export"; it stops processing new documents.

## 14. Messaging
> **Superseded in part by [ADR-0018](../adr/0018-whatsapp-identity-bsuid.md):** these tables live in `private`, keyed by the sender's BSUID (`wa_user_id`); phones are `phone_hash` (`"phone:" + E.164`) + mask, and `business_id` is set only by B19's link. Columns: migration `*_b18_whatsapp.sql`.

- `inbound_messages(wa_message_id unique, business_id null, profile_id null, from_hash, type, received_at, payload_redacted jsonb, status)`. The raw body is never logged. Media is copied to `sources` before processing.
- `outbound_messages(business_id, to_hash, category (service|utility|authentication|marketing), template_name, wa_message_id, status, cost_minor, cost_currency, sent_at)`. This drives the per-customer cost view (Q6).
- **Monday summary (B24):** `weekly_summaries(business_id, week_start, status, reason, error_code, figures jsonb)`, one row per shop and week; the figures follow §10 (confirmed rows only). `businesses.weekly_summary_enabled` is the STOP switch. States: [flows.md §14](flows.md). Who may be messaged first: [ADR-0050](../adr/0050-messages-kitabo-starts.md).

## 15. ERD
```mermaid
erDiagram
  BUSINESSES ||--o{ MEMBERSHIPS : has
  PROFILES ||--o{ MEMBERSHIPS : holds
  BUSINESSES ||--o{ CONSENTS : records
  PROFILES ||--o{ CONSENTS : gives
  BUSINESSES ||--o{ ACCOUNTS : owns
  BUSINESSES ||--o{ SOURCES : receives
  BUSINESSES ||--o{ TRANSACTIONS : books
  ACCOUNTS ||--o{ TRANSACTIONS : moves
  CATEGORIES ||--o{ TRANSACTIONS : classifies
  COUNTERPARTIES ||--o{ TRANSACTIONS : with
  TRANSACTIONS ||--o{ TRANSACTION_SOURCES : proven_by
  SOURCES ||--o{ TRANSACTION_SOURCES : proves
  BUSINESSES ||--o{ CATEGORIZATION_RULES : learns
  BUSINESSES ||--o{ REPORTS : generates
  BUSINESSES ||--o{ REPORT_COMMENTS : has
  REPORTS ||--o{ SHARE_LINKS : shared_via
  SHARE_LINKS ||--o{ SHARE_LINK_ACCESS : logs
  BUSINESSES ||--o{ TAX_ESTIMATES : estimates
  BUSINESSES ||--|| SUBSCRIPTIONS : pays_for
  SUBSCRIPTIONS ||--o{ PAYMENTS : settled_by
  BUSINESSES ||--o{ INBOUND_MESSAGES : receives
  INBOUND_MESSAGES ||--o{ SOURCES : carries
  BUSINESSES ||--o{ OUTBOUND_MESSAGES : sends
  BUSINESSES ||--o{ AI_USAGE : costs
  BUSINESSES ||--o{ AUDIT_LOG : audits

  BUSINESSES {
    uuid id PK
    text name
    text timezone "Africa/Kampala"
    smallint fiscal_year_start_month "7"
    char3 base_currency "UGX"
    text country_pack "ug"
  }
  PROFILES {
    uuid id PK "= auth.users.id"
    text phone_hash UK
    text phone_masked
    text locale "en|lg"
  }
  MEMBERSHIPS {
    uuid business_id FK
    uuid profile_id FK
    text role "owner|staff|accountant|sacco_viewer"
  }
  CONSENTS {
    uuid id PK
    text kind "terms|privacy|ai_processing|share_lender"
    text version
    timestamptz granted_at
    timestamptz revoked_at
  }
  ACCOUNTS {
    uuid id PK
    text kind "mobile_money|cash|bank"
    text provider
    bigint opening_balance_minor
    date opening_balance_date
  }
  SOURCES {
    uuid id PK
    text kind
    text storage_path
    text sha256 "UK per business"
    text status
    date retention_delete_after
  }
  TRANSACTIONS {
    uuid id PK
    uuid account_id FK
    text kind
    text direction "in|out"
    bigint amount_minor "gt 0"
    char3 currency
    timestamptz occurred_at
    date business_date
    text external_ref "UK with account, direction, ref_leg"
    text ref_leg "main or fee"
    text line_fingerprint
    bigint balance_after_minor
    uuid transfer_group_id
    uuid category_id FK
    uuid counterparty_id FK
    smallint confidence_bp "0–10000"
    jsonb confidence_signals
    text status "needs_review|confirmed|rejected|merged"
    uuid merged_into_id
    text efris_fdn
    text extractor_version
    text prompt_version
  }
  TRANSACTION_SOURCES {
    uuid transaction_id FK
    uuid source_id FK
    jsonb locator
  }
  CATEGORIES {
    uuid id PK
    text code UK
    text name_en
    text name_lg
    text_array allowed_kinds
  }
  COUNTERPARTIES {
    uuid id PK
    text display_name
    text phone_hash
    text phone_masked
  }
  CATEGORIZATION_RULES {
    uuid id PK
    int priority
    jsonb match
    text set_kind
    uuid set_category_id FK
  }
  REPORTS {
    uuid id PK
    text type "monthly|loan_pack"
    date period_start
    date period_end
    jsonb figures
    text inputs_hash "unique per shop, type and period"
    text domain_version
    text layout_version
    text status "rendering|ready"
    text storage_path
    timestamptz generated_at
  }
  REPORT_COMMENTS {
    uuid business_id PK, FK
    date month_start PK
    text facts_hash
    text status "submitting|submitted|ready|rejected|failed"
    text batch_id
    text prompt_version
    jsonb sentences
  }
  SHARE_LINKS {
    uuid id PK
    text token_hash UK
    text recipient_label
    timestamptz expires_at
    timestamptz revoked_at
  }
  SHARE_LINK_ACCESS {
    uuid share_link_id FK
    timestamptz at
    text outcome
  }
  TAX_ESTIMATES {
    uuid id PK
    text fiscal_year
    bigint turnover_to_date_minor
    bigint turnover_projected_minor
    bigint with_records_minor
    bigint without_records_minor
    text rule_version
  }
  SUBSCRIPTIONS {
    uuid business_id FK
    text status
    timestamptz current_period_end
  }
  PAYMENTS {
    uuid id PK
    text provider_ref UK
    bigint amount_minor
    text status
    timestamptz verified_at
  }
  INBOUND_MESSAGES {
    text wa_message_id UK
    text from_hash
    text status
  }
  OUTBOUND_MESSAGES {
    uuid id PK
    text category
    text template_name
    bigint cost_minor
  }
  AI_USAGE {
    uuid id PK
    uuid business_id FK
    uuid source_id FK
    text purpose
    int attempt
    text model_requested
    text model_used
    text prompt_version
    text outcome
    int input_tokens
    int output_tokens
    bigint cost_micro_usd
  }
  AUDIT_LOG {
    bigint id PK
    uuid actor_id
    text action
    jsonb before
    jsonb after
  }
```

## 16. Invariants (each becomes a database constraint or a property test)
1. `amount_minor > 0`; `direction in ('in','out')`; `currency = businesses.base_currency` (v1).
2. Transfer pairs: for each `transfer_group_id` there are exactly 2 non-merged rows, with directions out+in, equal amount and currency, and different accounts.
3. The `kind`/`direction` combination is one allowed by §4.
4. A `sale` row with direction `out` has a non-null `counterparty_id` or `needs_review` status.
5. Every non-merged transaction has ≥ 1 `transaction_sources` row (checked by a deferred constraint trigger).
6. `merged` ⇔ `merged_into_id is not null`, and the target is not itself merged.
7. `category.allowed_kinds` contains `transaction.kind`.
8. A report total equals the domain function's output over the same rows (property test).
9. The tax calculator is continuous at every band boundary of a `tax.json` (a test that runs whenever the file changes).
10. `audit_log` has no UPDATE or DELETE grants for any role.

## 17. Open questions raised here
- **Q15:** how presumptive tax applies to a business that started mid-year (pro-rata or not). Now in docs/facts.md.
- **Q16:** the default retention period N for raw statements (proposed 30 days); confirm with the user before the pilot.
