# Kitabo: status board

> Imported into every session by [CLAUDE.md](CLAUDE.md). **Status only, under 100 lines.** Facts and open questions: [docs/facts.md](docs/facts.md). Decisions: [docs/adr/](docs/adr/README.md). Full session entries: [docs/history/sessions.md](docs/history/sessions.md). A feature is `done` only when its Evidence cell shows proof. Status values: `todo` · `in-progress` · `done` · `blocked`. Plan column: `plans/<ID>-<slug>.md` once written; branch `<id>-<slug>`.

## Now
- **Gate A: passed 2026-12-14.** ADRs 0001–0014 accepted; no open conflicts ([docs/adr/README.md](docs/adr/README.md)). Application code may start. Gates D1 and D2 not started.
- **Next feature:** B01 step 10, Vercel half only. GitHub half done: draft PR #1 open, CI green (s9). Blocked on the user granting the Vercel GitHub App access to `AaronFrancis05/Kitabo`. D1 can run alongside in its own session.
- **Waiting on the user:** accounts before B01 ([BUILD_PLAN §9](docs/BUILD_PLAN.md)); 5 MTN + 5 Airtel statements (Q10) for B09–B11; 20 receipt photos (Q11) for B14.

## Last session
**2026-12-14 · session 9 · B01 step 10, part 1.** Committed steps 1–9, pushed `main` + branch, draft PR #1. CI failed once on gitleaks (403 listing PR commits, not a leak); fixed with job-level `pull-requests: read`. Added `apps/api/server.ts` so Vercel's Hono preset finds the real entry. CI green: run 49240461894. Vercel project creation failed: `repo_not_found` (the Vercel GitHub App can't see the repo). **Next:** the user grants access; then create `kitabo-api` + `kitabo-web`, deploy previews, curl `/health` (`fra1`), close out B01.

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
| B01 | Monorepo skeleton, env validation, /health, CI | in-progress | [B01-monorepo-skeleton.md](plans/B01-monorepo-skeleton.md) (approved) | steps 1–9 local green (s8); PR #1 CI green, run 49240461894 (s9); Vercel previews pending (blocked on repo access) |
| B02 | Local Supabase + pgTAP harness | todo | — | — |
| B03 | Schema 1 (businesses, memberships, consents, audit_log) + RLS | todo | — | — |
| B04 | Schema 2 (accounts, sources, transactions, …) + RLS | todo | — | — |
| B05 | packages/domain: money, dates, tax calculator | todo | — | — |
| B06 | API foundation (Hono, JWT, scoped DB, logging, limits) | todo | — | — |
| B07 | Job system (pgmq, pg_cron drain, DLQ) | todo | — | — |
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
