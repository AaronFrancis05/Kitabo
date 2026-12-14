# Kitabo: status board

> Imported into every session by [CLAUDE.md](CLAUDE.md). **Status only, under 100 lines.** Facts and open questions: [docs/facts.md](docs/facts.md). Decisions: [docs/adr/](docs/adr/README.md). Full session entries: [docs/history/sessions.md](docs/history/sessions.md). A feature is `done` only when its Evidence cell shows proof. Status values: `todo` · `in-progress` · `done` · `blocked`. Plan column: `plans/<ID>-<slug>.md` once written; branch `<id>-<slug>`.

## Now
- **Gate A: passed 2026-12-14.** ADRs 0001–0015 accepted; no open conflicts ([docs/adr/README.md](docs/adr/README.md)). Application code may start. Gates D1 and D2 not started.
- **Next feature:** B08 (packages/ai client). B07 done locally (s20) on branch `b07-job-system` (cut from `b06-api-foundation`), uncommitted; rebase onto `main` before its PR (`pnpm-lock.yaml` conflict → rerun `pnpm install`). Its 3 migrations `20261214180001–3_b07_*` are not on Frankfurt (ask before `db push`); after a push the hosted cron runs but does nothing until the user sets Vault `kitabo_drain_url` + `kitabo_drain_secret` and Vercel env `INTERNAL_DRAIN_SECRET`. B01–B06 merged to `main` (PRs #7, #8; main CI run 49301206156 green on f86ddcd); B06 migration `20261214170001_b06_rate_limits` on Frankfurt (advisors: INFO only). Vercel env set; api preview `kitabo-b1oco3hax` `/health` 200 fra1, `/v1` 401 (esbuild bundle, V64). Production `KITABO_ENV` = production (set by the user, s20). Tax figures still unverified (Q1/Q2/Q3/Q15 open; an unopened Income Tax (Amendment) Act 2026 may change them). Frankfurt holds B03's 3 + B04's 4 + B06's 1 migrations. Vercel projects aren't git-linked yet (CLI deploys only). D1 can run alongside in its own session.
- **Waiting on the user:** accounts before B01 ([BUILD_PLAN §9](docs/BUILD_PLAN.md)); 5 MTN + 5 Airtel statements (Q10) for B09–B11; 20 receipt photos (Q11) for B14.

## Last session
**2026-12-14 · session 20 · B07 built.** [Plan](plans/B07-job-system.md) steps 1–12 ticked, status `done`. pgmq queues + `job_*` definer functions + `job_failures`; signed pg_cron drain (`drain_kick`, nonces); `POST /internal/jobs/drain` through the entry facade (D17, approved mid-build); `@vercel/functions` 4.0.0; V66. All green, 4 breaks FAIL→PASS. **Next:** commit/PR B07 when asked, then plan B08.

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
| B07 | Job system (pgmq, pg_cron drain, DLQ) | done | [B07-job-system.md](plans/B07-job-system.md) | lint + typecheck 0; `pnpm test` 29 files / 367; `pnpm db:test` 21 files / 676 PASS; `pnpm test:api-db` 11/11; 4 breaks FAIL→PASS; bundle builds; docker `/health` 200 (s20); not committed, migrations not on Frankfurt |
| B08 | packages/ai client (structured output, cost log, caching) | todo | — | — |
| B09 | MTN MoMo CSV parser + reconciliation | blocked | — | needs 5 anonymised MTN statements (Q10) |
| B10 | MTN MoMo PDF parser | blocked | — | needs samples (Q10) |
| B11 | Airtel Money CSV + PDF parsers | blocked | — | needs 5 anonymised Airtel statements (Q10) |
| B12 | Fallback line extractor (Haiku) | todo | — | — |
| B13 | Text/SMS extractors (English + Luganda amounts) | todo | — | — |
| B14 | Image extractor (receipts, EFRIS FDN, bbox) | blocked | — | needs 20 receipt photos (Q11) |
| B15 | Categoriser + confidence formula | todo | — | — |
| B16 | De-duplication and linking | todo | — | — |
| B17 | Eval harness + CI gate | todo | — | — |
| B18 | WhatsApp webhook + Messenger adapter | todo | — | — |
| B19 | Onboarding state machine + consent | todo | — | — |
| B20 | Media pipeline → extraction → summary reply | todo | — | — |
| B21 | Review loop + learned rules | todo | — | — |
| B22 | Voice notes via Sunbird | todo | — | — |
| B23 | Auth: OTP via SMS hook → WhatsApp; admin TOTP | todo | — | — |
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
