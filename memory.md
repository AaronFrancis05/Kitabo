# Kitabo: status board

> Imported into every session by [CLAUDE.md](CLAUDE.md). **Status only, under 100 lines.** Facts and open questions: [docs/facts.md](docs/facts.md). Decisions: [docs/adr/](docs/adr/README.md). Full session entries: [docs/history/sessions.md](docs/history/sessions.md). A feature is `done` only when its Evidence cell shows proof. Status values: `todo` · `in-progress` · `done` · `blocked`. Plan column: `plans/<ID>-<slug>.md` once written; branch `<id>-<slug>`.

## Now
- **Gate A: passed 2026-12-14.** ADRs 0001–0016 accepted (0016 = Groq provider switch, s22); no open conflicts (s23). Application code may start. Gates D1 and D2 not started.
- **Now: Q44 reply latency, done (s74)** ([Q44-reply-latency.md](plans/Q44-reply-latency.md), [ADR-0020](docs/adr/0020-fast-guarded-drain-tick.md)): 33.5 s live (one PDF; its 5 payments were missed, Q46), idle 0 requests. Migration on Frankfurt (26). [PR #25](https://github.com/AaronFrancis05/Kitabo/pull/25) CI green, merged on the user's word (s74). **B22 done (s83):** live on Preview + Frankfurt 28; commit `2e86b92`, [PR #31](https://github.com/AaronFrancis05/Kitabo/pull/31) CI green except `evals` (Groq, Q33; safety 0/0), merged `0d0f915` (s84); Sunbird Preview only until Q19. Open follow-ups: Q48 Luganda first-call timeouts, Q49 *nguze* direction (`voice_message@2`, needs the eval gate). Vault `kitabo_drain_url` = `''` (drain off, s84). **Now: B23 step 1 stopped (s85):** Q23 probe shows Auth leaks unknown numbers (V108); **decided: start web sign-in in WhatsApp** (nonce wa.me link → bot sends a single-use sign-in link; phone OTP off); next: probe `generateLink`, new ADR superseding ADR-0005, re-plan ([B23-auth-otp.md](plans/B23-auth-otp.md), branch `b23-auth-otp`). **Open: Q46**, non-statement PDFs with payments are dropped; needs its own plan. Meta's alias → B22 preview. B17 baseline still deferred until a paid key.
- **Waiting on the user:** B22: check the Luganda number-word list (Q36); accounts before B01 ([BUILD_PLAN §9](docs/BUILD_PLAN.md)); 5 MTN + 5 Airtel statements (Q10) for B09–B11; 20 receipt photos (Q11) for B14; a paid Anthropic or Groq key for the B17 eval baseline.

## Last session
**2026-12-22 · session 85 · B23 step 1 (Q23 probe).** Local Auth, phone + dummy hook: unknown number → 422 `otp_disabled`, known → 200, timing gap, 429 only for known (V108); hook payload and local config needs (V109); limits, no per-code verify cap (V110); Q23 answered, Q20 partly. Config restored. 0 USD, 0 WhatsApp sends. **Decided:** sign-in starts in WhatsApp. **Next:** probe `generateLink` + `verifyOtp(token_hash)`, ADR, re-plan B23.
## Feature registry

### Stage A: design the logic (Gate A)
| ID | Feature | Status | Plan | Evidence |
|---|---|---|---|---|
| A1 | Bootstrap docs (git, CLAUDE.md, memory.md, BUILD_PLAN.md, ADR template) | done | — | files on disk, not committed (s1); approved at Gate A 2026-12-14 (s6) |
| A2 | Domain and ledger + ERD | done | — | [domain.md](docs/architecture/domain.md) draft, 405 lines (s2); approved at Gate A 2026-12-14 (s6) |
| A3 | Flows and state machines (FigJam + mermaid) | done | — | [flows.md](docs/architecture/flows.md) draft + board, diagrams 01–15; no board screenshot saved (s2); approved at Gate A 2026-12-14 (s6) |
| A4 | Threat model | done | — | [threat-model.md](docs/security/threat-model.md) draft, SEC-01…48 (s2); approved at Gate A 2026-12-14 (s6) |
| A5 | AI pipeline spec | done | — | [ai-pipeline.md](docs/architecture/ai-pipeline.md) draft; cost and confidence recomputed with `node -e` (s3); approved at Gate A 2026-12-14 (s6) |
| A6 | ADRs 0001–0013 | done | — | 13 ADRs + index; headings and 63 links checked (s4); approved at Gate A 2026-12-14 (s6) |
| A7 | Agent context layout (this board, facts, rules, context map, plans) | done | — | [ADR-0014](docs/adr/0014-agent-context-layout.md); line budgets and link check in s5; approved at Gate A 2026-12-14 (s6) |

### Stage D: Figma design (Gate D1 = direction, Gate D2 = screens)
| ID | Feature | Status | Plan | Evidence |
|---|---|---|---|---|
| D1 | Research moodboard | todo | — | — |
| D2 | PRODUCT.md + 3 directions (Gate D1) | todo | — | — |
| D3 | Foundations (Figma variables) | todo | — | — |
| D4 | Icon system | todo | — | — |
| D5 | Components | todo | — | — |
| D6 | Screens | todo | — | — |
| D7 | WhatsApp flow prototypes | todo | — | — |
| D-review | impeccable critique + accessibility review (Gate D2) | todo | — | — |

### Stage B: backend
| ID | Feature | Status | Plan | Evidence |
|---|---|---|---|---|
| B01 | Monorepo skeleton, env validation, /health, CI | done | [B01-monorepo-skeleton.md](plans/B01-monorepo-skeleton.md) | steps 1–9 local green (s8); PR #1 CI green, run 49240461894 (s9); api preview `/health` 200 `region: fra1` (kitabo-15yfz39bq), web preview 200 (kitabo-n6dgr4l6x); CI run 49244974088 green on `7b22677` (s10) |
| B02 | Local Supabase + pgTAP harness | done | [B02-local-supabase-pgtap.md](plans/B02-local-supabase-pgtap.md) | Q24 measured, V52; Supabase `bqmskqgomarrtlgrxjmi` region `eu-central-1` (MCP, s11); `pnpm db:test` PASS 2 files / 6 tests, guard break → FAIL → PASS, Q26 → V53 (s12); PR #3 CI `db` PASS 2 files / 6 tests ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49259230040/job/151549711137)) |
| B03 | Schema 1 (businesses, memberships, consents, audit_log) + RLS | done | [B03-schema-1-rls.md](plans/B03-schema-1-rls.md) | `pnpm db:test` PASS 8 files / 223 tests; breaks FAIL→PASS; remote push + security advisors `[]` (s13); PR #4 CI `db` PASS 223 ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49265472355/job/151569967983)) |
| B04 | Schema 2 (accounts, sources, transactions, …) + RLS | done | [B04-schema-2-rls.md](plans/B04-schema-2-rls.md) | `pnpm db:test` PASS 18 files / 592 tests; 3 breaks FAIL→PASS; Frankfurt push (7 migrations) + security advisors `[]` (s14); PR #5 CI `db` PASS 592 ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49280081557/job/151620329327)) |
| B05 | packages/domain: money, dates, tax calculator | done | [B05-domain-money-dates-tax.md](plans/B05-domain-money-dates-tax.md) | `pnpm test` 15 files / 238 passed, lint + typecheck exit 0; 3 breaks FAIL→PASS (s16); tax figures unverified (Q1–Q3, Q15); not pushed |
| B06 | API foundation (Hono, JWT, scoped DB, logging, limits) | done | [B06-api-foundation.md](plans/B06-api-foundation.md) | lint + typecheck 0; `pnpm test` 24 files / 312; `pnpm db:test` 19 files / 612 PASS; `pnpm test:api-db` 8/8; 4 breaks FAIL→PASS (RLS backstop holds); docker `/health` 200; Vercel preview kitabo-b1oco3hax `/health` 200 fra1, `/v1` 401 (s18); not pushed, migration not on Frankfurt |
| B07 | Job system (pgmq, pg_cron drain, DLQ) | done | [B07-job-system.md](plans/B07-job-system.md) | lint + typecheck 0; `pnpm test` 29 files / 367; `pnpm db:test` 21 files / 676 PASS; `pnpm test:api-db` 11/11; 4 breaks FAIL→PASS; bundle builds; docker `/health` 200 (s20); PR #9 CI green, run 49310620559 (s21); migrations on Frankfurt (s24) |
| B08 | packages/ai client (structured output, cost log, caching) | done | [B08-ai-client.md](plans/B08-ai-client.md) | steps 1–10 (s23): lint + typecheck 0; `pnpm test` 36 files / 502; `pnpm db:test` 22 files / 736 PASS; `pnpm test:api-db` 14/14; bundle builds; 4 breaks FAIL→PASS; step 11 (s24): `pnpm test:ai-live` Groq 1 passed, 2 `ok`, cached_tokens 1024 (V71); step 12 (Anthropic) open; migration on Frankfurt, advisors INFO only; PR #10 CI green, run 49483767322, merged `0b6ecfa` (s24) |
| B09 | MTN MoMo CSV parser + reconciliation | blocked | — | needs 5 anonymised MTN statements (Q10) |
| B10 | MTN MoMo PDF parser | blocked | — | needs samples (Q10) |
| B11 | Airtel Money CSV + PDF parsers | in-progress | [B11-airtel-pdf-parser.md](plans/B11-airtel-pdf-parser.md) | **PDF part done (s27):** lint + typecheck 0; `pnpm test` 47 files / 614; airtel-01 sample 57/57 rows + totals (local); breaks (a) 4 FAIL, (b) 6 FAIL → PASS; api bundle 0 pdfjs; docker `/health` 200; PR #13 CI green (run 49496037184), merged `9c7e992`. CSV part needs a sample (Q10); **Q45 fix (s71):** `@1.0.1`, `pnpm test` 102 / 1,469, break 2 FAIL → PASS, stored source 57/57 reconciled (local), not committed |
| B12 | Fallback line extractor (Haiku) | done | [B12-fallback-line-extractor.md](plans/B12-fallback-line-extractor.md) | lint + typecheck 0; `pnpm test` 44 files / 582; `pnpm db:test` 22 files / 736 PASS; `pnpm test:api-db` 14/14; bundle builds; docker `/health` 200; breaks (a) 5 FAIL, (b) 3 FAIL → PASS; live Groq 1 passed, reconciled, USD 0 (s26); step 14 (Anthropic) open; PR #12 CI green, merged `ab54ec6` (s27) |
| B13 | Text/SMS extractors (English + Luganda amounts) | done | [B13-text-sms-extractors.md](plans/B13-text-sms-extractors.md) | lint + typecheck 0; `pnpm test` 56 files / 768; `pnpm db:test` 22 files / 736 PASS; `pnpm test:api-db` 14/14; bundle builds; docker `/health` 200; breaks (a) 2 FAIL, (b) 1 FAIL → PASS; live Groq 10/10 cases, 10 calls, USD 0 (s29); PR #14 CI green (run 49527532350), merged `9a6577d`; **SMS-patterns follow-up** ([plan](plans/B13-sms-patterns.md), s31): lint + typecheck 0; `pnpm test` 58 files / 857; samples 38/38 (local); `pnpm db:test` 736 PASS; `pnpm test:api-db` 14/14; docker `/health` 200; breaks (a) 6, (b) 2 FAIL → PASS; live Groq 20/20, USD 0; commit `7d8ce35`, [PR #15](https://github.com/AaronFrancis05/Kitabo/pull/15) open (s32), merged `9476581` (s36); **money-in follow-up** (V76, s32): `pnpm test` 59 files / 885; samples 71/71 (local); breaks (a) 1, (b) 1 FAIL → PASS; api bundle builds; commit `457b4c9` (s32) |
| B14 | Image extractor (receipts, EFRIS FDN, bbox) | blocked | — | needs 20 receipt photos (Q11) |
| B15 | Categoriser + confidence formula | done | [B15-categoriser-confidence.md](plans/B15-categoriser-confidence.md) | plan approved (s32); steps 1–2 done: categorise-pack, confidence, ug-categories tests 6 files / 90 passed, lint + typecheck 0 (s33); step 3 labels corrected by the user, commit `719d4c8`; step 4 local labels 48/48, `pnpm test` 64 files / 944 (s33); step 4 commit `5a98744`; steps 5–6 (rule stages; prompt + schema `categorise@1`) commit `8e1141f`; step 7 (model stage, `categoriseRows`) commit `de31b5a`; step 8 safety tests, `pnpm test` 67 files / 1,007, lint + typecheck 0 (s34); step 9 e2e 12 passed; step 10: lint + typecheck 0, `pnpm test` 68 / 1,019, `pnpm db:test` 736 PASS, `pnpm test:api-db` 14/14, bundle 0, docker `/health` 200 (s35); step 11 breaks (a) 9, (b) 5 FAIL → PASS; step 12 live Groq 1 passed, 2 calls, 15/17 agreement, USD 0 (s36); PR #16 CI green (run 49721044024), merged `08ef9e7` (s36) |
| B16 | De-duplication and linking | done | [B16-dedup-linking.md](plans/B16-dedup-linking.md) | [ADR-0017](docs/adr/0017-dedup-key-provider-ref-movement.md) accepted (s37); steps 1–11 (s38): `pnpm db:test` 24 files / 776 PASS (local); `pnpm test` 70 / 1,056; lint + typecheck 0; `pnpm test:api-db` 14/14; bundle 0; docker `/health` 200; local samples 4/4 + 3/3; breaks (a) 1, (b) 2 FAIL → PASS; Frankfurt push, local = remote (14), advisors INFO only (s38); commit `f4f0418`, PR #17 CI green (run 49726706818), merged `29dcbb9` (s39) |
| B17 | Eval harness + CI gate | done | [B17-eval-harness.md](plans/B17-eval-harness.md) | plan approved (s39); steps 1–10, 12 (s40): eval tests 6 / 50, `pnpm test` 76 / 1,106, `pnpm db:test` 776 PASS, lint + typecheck 0, breaks (a) exit 1, (b) 6/7 → PASS; live Groq incomplete (429 at call 102), injection 0 confirmed, USD 0.029; retry s41 incomplete again (102 calls, ~100 RPD), USD 0.030; baseline **deferred** by the user until a paid key (s41) |
| B18 | WhatsApp webhook + Messenger adapter | done | [B18-whatsapp-webhook.md](plans/B18-whatsapp-webhook.md) | plan approved (s42); Meta facts V78–V85; steps 1–10 (s43): ADR-0018; lint + typecheck 0; `pnpm test` 83 / 1,173; `pnpm db:test` 25 / 810 PASS (local); `pnpm test:api-db` 19/19; breaks (a) 10, (b) FAIL → PASS; bundle 0; docker `/health` 200; SEC-01, SEC-02 done; Frankfurt push (15), advisors INFO only; PR #19 CI green (run 49764962437), merged `bd25e74` (s43); step 12 live (s44): Meta POSTs 200, inbound 1 (`text`), reply sent (to phone, V89) → `read` via 3 applied statuses, rerun `already_sent` |
| B19 | Onboarding state machine + consent | done | [B19-onboarding-consent.md](plans/B19-onboarding-consent.md) | plan approved (s46); step 1: Q41 probe (V91); steps 2–6 (s46): lint + typecheck 0, `pnpm test` 85 / 1,217, `pnpm db:test` 26 / 866 PASS (local); step 7 (s47): onboarding tests 68, `pnpm test` 87 / 1,285, lint + typecheck 0; step 8 (s48): `pnpm test:api-db` 28 (9 new); step 9 (s49): conversation test 6, `pnpm test:api-db` 6 / 34, `pnpm test` 87 / 1,286; steps 10–11 (s50): full checks green, `pnpm db:test` 26 / 866, docker `/health` 200; breaks (a) pgTAP + api-db, (b) 3, (c) 1 FAIL → PASS; step 12 (s51): Frankfurt push (18), advisors INFO only; prod `/legal/*` 200 no login; live onboarding from the user's phone → `first_upload`, 4 consents, 3 accounts, 7 replies `read`, 0 job failures; V92 (131030); `WA_DEV_RECIPIENTS` cleared; follow-up s52: fallback warn `details`; commit `9f7da94`, PR #21 merged `bb269e0` |
| B20 | Media pipeline → extraction → summary reply | done | [B20-media-pipeline.md](plans/B20-media-pipeline.md) | plan approved (s53); steps 1–3 (s53): facts V93–V95, Q42; `pnpm db:test` 27 / 916 PASS (local); `pnpm test` 89 / 1,313, lint + typecheck 0; step 4 (s54): media tests 47, `pnpm test` 90 / 1,360; step 5 (s55): `pnpm test` 92 / 1,375, break 1 FAIL → PASS; step 6 (s56): books tests 19 (airtel-01 local 57 rows, rerun 0 inserts), `pnpm test` 94 / 1,401, break 1 FAIL → PASS; step 7 (s57): `pnpm test:api-db` 7 / 41 (airtel-01 local 57 txns + 57 proofs, resend 0 new), break 2 FAIL → PASS; step 8 (s58): books-ingest api-db 9, `pnpm test:api-db` 8 / 50, `pnpm db:test` 28 / 927, `pnpm test` 94 / 1,403, breaks 2 FAIL → PASS; step 9 (s59): `pnpm db:test` 29 / 934, books-password api-db 4 (leak check: logs, pg_dump, pgmq), `pnpm test:api-db` 9 / 54, `pnpm test` 94 / 1,404, break 1 FAIL → PASS; step 10 (s60): summary unit 10 + api-db 1 (3 uploads → 1 reply), `pnpm test` 95 / 1,414, `pnpm test:api-db` 10 / 55, break 1 FAIL → PASS; step 11 (s61): wiring, `pnpm test` 96 / 1,419, `pnpm db:test` 29 / 934, `pnpm test:api-db` 10 / 55, bundle (pdfjs external), docker `/health` 200; step 12 (s62): breaks (a) 5, (b) SEC-26 api-db, (c) leak, (d) pgTAP inv. 5 FAIL → PASS, `pnpm test:api-db` 10 / 56; step 13 live (s63): Frankfurt push (22), advisors INFO + Auth WARN; phone test airtel-01 71 rows reconciled, duplicate reply `read`, photo waiting, one summary `read`, 24 Groq calls USD 0.010; 3 live bugs fixed with tests + breaks, `pnpm test` 98 / 1,425; step 13a (s64): last-read give-up, api-db (drain ×3 → `failed`, 1 summary, `job_failures`), break FAIL → PASS, `pnpm test` 98 / 1,425, `pnpm test:api-db` 10 / 58, `pnpm db:test` 29 / 934, lint + typecheck 0; close-out written; step 13 (s64): no `WA_DEV_RECIPIENTS` on Preview, preview `dpl_2mCBh7AgxEkHTXPvp35mGr9yrYzd` fra1 behind Meta's alias, `/health` 200, handshake 200, wrong token 403, unsigned POST 401; api build 0; SEC-32 page cap (s65): `pnpm test` 98 / 1,427, breaks (a) 2, (b) 1 FAIL → PASS; commits `5191222`, `dfda80a`, `7395fe1`, PR #22 CI green except `evals` (Groq 429, Q33, not required), merged `edf8872` (s65) |
| B21 | Review loop + learned rules | done | [B21-review-loop.md](plans/B21-review-loop.md) | plan approved (s66); steps 1–12 (s67): ADR-0019; `pnpm db:test` 32 / 1,080 PASS (local); 4 breaks FAIL → PASS; `pnpm test` 102 / 1,463; `pnpm test:api-db` 11 / 60; docker `/health` 200; step 13 (s67): Frankfurt push (25), advisors INFO + Auth WARN; preview checks green; phone test blocked by Meta (V98); s68: Q43 cleared, phone test 20 questions → 20 taps → 20 corrections + audit, 42 sends `read`, 0 job failures, USD 0.0014; rule offer not verified live (PDF unreconciled, Q45); SEC-07 done; commits `f28a2fe`, `ec29896`, PR #23 CI green (run 50197776895), merged `5e4d448` (s69); **rule offer verified live (s71):** reconciled Airtel PDF → 10 answers → offer `ry` → 1 rule from a correction, 0 job failures |
| B22 | Voice notes via Sunbird | done | [B22-voice-notes.md](plans/B22-voice-notes.md) | plan approved (s76); step 1 run (V102): 10/10 transcribed, 4/12 amounts right in digits; step 1a number-word reader, native corrections added, break FAIL → PASS (s76); steps 2–3 (s77): ADR-0021, `pnpm db:test` 34 / 1,126 PASS (local), 2 breaks FAIL → PASS, `pnpm test` 104 / 1,541; steps 4–5 (s78): lint + typecheck 0, `pnpm test` 106 / 1,618, api build 0, 4 breaks FAIL → PASS; live Groq Luganda 0/6 amounts (V104); steps 6–7 (s79): `pnpm test` 106 / 1,650, 4 breaks FAIL → PASS, api build 0; 5a live, partly run: Luganda 3/5 amounts, 0 wrong (V105); s80: 5a done (V106, 17 calls); step 8: lint + typecheck 0, `pnpm test` 108 / 1,676, `pnpm test:api-db` 11 / 61, `pnpm db:test` 34 / 1,126, api build 0, 5 breaks FAIL → PASS; step 9 (s81): `pnpm test` 108 / 1,681, `pnpm test:api-db` 12 / 64, api build 0, 2 breaks FAIL → PASS; step 10 (s82): `pnpm test` 108 / 1,682, `pnpm db:test` 34 / 1,126, `pnpm test:api-db` 12 / 64, docker `/health` 200, breaks (a) 3, (b) 3, (c) 5 FAIL → PASS; evals not run; step 11 live (s82): Frankfurt 28, 3 voice rows `needs_review` with locators, replies `read`, job failures 3 → 3; step 11a pin: `pnpm db:test` 35 / 1,151, `pnpm test` 108 / 1,683, `test:api-db` 12 / 65, 2 breaks FAIL → PASS, live Luganda re-run pinned `lug`; step 12 (s83): V107, Q48, Q49, SEC-32/35, line budgets in limit; not committed |
| B23 | Auth: OTP via SMS hook → WhatsApp; admin TOTP | in-progress | [B23-auth-otp.md](plans/B23-auth-otp.md) | plan approved (s84) |
| B24 | Monday summary job | todo | — | — |
| B25 | Monthly P&L + cash-flow PDF | todo | — | — |
| B26 | Loan pack + share links | todo | — | — |
| B27 | Billing + PaymentProvider | todo | — | — |
| B28 | Admin API | todo | — | — |
| B29 | Delete my data | todo | — | — |
| B30 | Sentry + PostHog + uptime | todo | — | — |

### Stage F: frontend (only after Gate D2)
| ID | Feature | Status | Plan | Evidence |
|---|---|---|---|---|
| F01 | Tokens, fonts, icons package | todo | — | — |
| F02 | UI primitives + preview route | todo | — | — |
| F03 | Landing page | todo | — | — |
| F04 | Sign-in | todo | — | — |
| F05 | Home | todo | — | — |
| F06 | Transactions | todo | — | — |
| F07 | Transaction detail + proof viewer | todo | — | — |
| F08 | Needs-your-help queue | todo | — | — |
| F09 | Reports | todo | — | — |
| F10 | Tax | todo | — | — |
| F11 | Loan pack + sharing | todo | — | — |
| F12 | Team | todo | — | — |
| F13 | Settings, language, delete data | todo | — | — |
| F14 | Billing | todo | — | — |
| F15 | Admin | todo | — | — |
| F16 | Lender share page | todo | — | — |

### Stage L: launch hardening
| ID | Feature | Status | Plan | Evidence |
|---|---|---|---|---|
| L1 | Security review | todo | — | — |
| L2 | Load test | todo | — | — |
| L3 | Backups + restore drill | todo | — | — |
| L4 | Privacy policy + terms draft | todo | — | — |
| L5 | Launch checklist | todo | — | — |
| L6 | Docker compose on VPS | todo | — | — |
