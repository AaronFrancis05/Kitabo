# Kitabo build plan: design first, then backend and frontend

## Context

The project folder `d:\BSSE-S PROGRAMMING\DESKTOP 2026\AI BOOKKEEPING ASSITANT` is empty. The source is the "AI bookkeeping assistant: launch and build plan" PDF (11 Dec 2026). Kitabo is a WhatsApp bookkeeping assistant for Kampala shops: it turns MoMo statements, receipt photos and voice notes into books, a presumptive-tax estimate and a loan-ready pack.

What you asked for, and how this plan handles it:

| You asked for | How the plan does it |
|---|---|
| Separate frontend and backend | A monorepo with `apps/web` (Next.js) and `apps/api` (Hono). They share only typed contracts in `packages/contracts`. |
| Top-level security | A threat model and design reviews come before any code; the controls are in §4. |
| Cheap prototype | USD 0 while building (Vercel Hobby + Supabase Free); about USD 45 a month once customers pay. |
| Docker on a VPS later | Every Vercel-specific part sits behind an adapter, and CI builds Docker images from day one so the move stays possible. |
| Small features | About 50 numbered features, one branch and one PR each, each with tests and a "done when" line (§6). |
| Look at every design decision before code | Stage A: diagrams, ADRs and the threat model, approved before any code. |
| Figma before frontend | Stage D designs everything in Figma; frontend code starts only after you approve the screens. |
| Real icons, not emoji | A Figma icon system on a 24 px grid, exported as SVG to `packages/icons`. |
| `memory.md` progress log | Kept at the repo root and updated every session, with verified evidence (§7). |

### Problems in the original plan that research found (fixed here)
1. **Vercel Cron can't run the job queue.** On the Hobby plan, cron runs only once a day and the plan doesn't allow commercial use ([Vercel cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Hobby plan](https://vercel.com/docs/plans/hobby)). Fix: a Postgres queue (pgmq) triggered by pg_cron inside Supabase. It works the same on Vercel and on a VPS.
2. **MTN MoMo callbacks are unsigned and never retried.** MTN recommends checking the status with a GET request ([MTN callback docs](https://momoapi.mtn.com/api-documentation/callback)). Fix: a callback only starts a check. A payment counts as paid only after our own authenticated GET status call confirms it, and polling catches callbacks that never arrive.
3. **The AI's own confidence score is unreliable on its own.** Fix: confidence combines checks we run in code: the statement balance reconciles, a receipt matches a statement line, and a learned rule matched.
4. **Withdrawals and transfers between wallets aren't costs, and neither is owner drawing.** A flat transaction list would overstate costs. Fix: wallet *accounts* (MTN, Airtel, cash, bank) and a *transfer* transaction kind, so only the fee counts as a cost.
5. **The WhatsApp 24-hour window.** The Monday summary and payment reminders often arrive outside the 24-hour customer-service window, so they need pre-approved (paid) utility templates. They are budgeted and tracked per customer.
6. **WhatsApp media links expire in about 5 minutes.** Fix: the worker copies media to private storage straight away.
7. **The `/production-frontend-design` skill doesn't exist.** The plan uses **impeccable** and **design-taste-frontend**, as you chose.

## 1. Decisions you've made (confirmed)
- **Design skills:** design-taste-frontend sets the direction for the landing page. impeccable handles the dashboard, the design system, critique and polish. Both share one palette and one typeface.
- **References:** free galleries, because the Mobbin connector isn't signed in and there are no browser tools. Sources: Dribbble, Behance, SaaS Pages, The UI Index, Design Details, Collect UI, Refero (free tier), NicelyDone (free previews), Land-book, Lapa Ninja and One Page Love. I screenshot them with **headless local Chrome** (installed at `C:\Program Files\Google\Chrome`) and upload the shots to a Figma moodboard page. Dribbble blocked a plain fetch, so if headless Chrome is blocked too, a screenshot of the "Kept" shot from you is the fallback.
- **Hosting:** Vercel + Supabase for the prototype, then Docker on a VPS for production.
- **Imagery:** real product UI (WhatsApp chats, report cards, tax figures with real-looking UGX data that adds up) plus licensed stock photos of East African traders. Every photo gets one crop set and one colour treatment and is listed in `assets/images/manifest.json` (slot, source, licence, photographer), so your own photos can replace them later.

## 2. Architecture

### Repo layout (pnpm workspaces; your machine already has Node 24, pnpm 12, Docker 29, git and gh)
```
kitabo/
  apps/web/            Next.js App Router: landing, owner dashboard, admin, public share page. Holds no secrets; calls only apps/api.
  apps/api/            Hono on Node: REST API, WhatsApp webhook, payment callbacks, auth hook, job worker.
  packages/contracts/  Zod schemas and types for every API request and response. This is the only coupling between web and api.
  packages/domain/     Pure logic with no I/O: money (bigint), dates in Kampala time, July–June tax year, ledger, P&L, tax calculator.
  packages/ai/         Claude client wrapper, versioned prompts, extractors (statement/image/text), categoriser.
  packages/country-packs/ug/  tax.json (dated by when each rule applies), categories.json, statement formats, WhatsApp templates, i18n (English and Luganda).
  packages/icons/      SVGs exported from Figma, turned into React components.
  packages/tokens/     CSS variables generated from Figma variables.
  supabase/            migrations, seed, pgTAP row-level-security (RLS) tests.
  evals/               anonymised samples, expected JSON, runner.
  infra/docker/        Dockerfiles for web, api and worker, plus compose.yaml (for the VPS later; built in CI from day one).
  docs/                adr/, architecture/, security/, BUILD_PLAN.md
  CLAUDE.md  memory.md  PRODUCT.md  DESIGN.md
```

### How it runs
- **Prototype:** two Vercel projects (`web` and `api`, Node runtime). Supabase sits in Frankfurt (`eu-central-1`, [ADR-0007](adr/0007-data-region-eu-frankfurt.md)) with Postgres, Auth, Storage, pgmq, pg_cron, pg_net and Vault. Supabase Free pauses after a week without activity and has no backups, which is fine while building. Before the first paying customer: Vercel Pro and Supabase Pro.
- **Production on a VPS (later):** the same code runs as containers for web, api and a long-running **worker** that drains the same queue with the same handlers. Caddy handles TLS. Supabase Cloud stays, or is self-hosted later.
- **Adapters:** everything platform-specific sits behind one: `Runtime.waitUntil`, `Queue`, `FileStore`, `Messenger` (WhatsApp), `SpeechToText` (Sunbird), `PaymentProvider` and `LLM`. Moving to the VPS swaps adapters, not business code.

### Path of an incoming WhatsApp message
1. The webhook verifies the request's HMAC signature, saves the message, queues a job and returns 200 within about a second.
   - Saving is idempotent: `inbound_messages` has a unique WhatsApp message ID, so a repeated delivery never counts twice.
   - Queuing uses `pgmq.send`.
2. **Fast path:** `waitUntil` drains the queue right away. **Safety net:** pg_cron calls a signed `/internal/jobs/drain` every minute.
3. The worker:
   1. copies the media to private Storage;
   2. extracts the transactions and writes them to the ledger;
   3. sends one short reply of up to 600 characters.
4. Retries use backoff. A job that fails 3 times goes to a dead-letter queue, shows in the admin view, and sends you a WhatsApp alert.

### How frontend and backend connect
- The browser **never** queries Postgres. It sends passwords to Supabase Auth and nothing else; our web server keeps the session in HttpOnly cookies and calls the API (ADR-0054).
- Web calls api with the user's access token. The API verifies the JWT against Supabase's signing keys, then queries the database **as that user**, so RLS still enforces tenant isolation even if API code has a bug.
- The service-role key is used only in `apps/api/src/system/**` (webhooks, worker), and a lint rule blocks importing it anywhere else.

## 3. Data model (key additions to the original table list)
- `accounts`: the business's wallets (MTN MoMo, Airtel Money, cash, bank).
- `transactions`:
  - money: `amount bigint` + `currency`, `direction`, and `kind`, one of sale, expense, transfer, fee, drawing, loan_in, loan_repayment;
  - links: `account_id`, `category_id`, `counterparty_id`;
  - source data: `external_ref` (the MoMo transaction ID, unique per business and provider, used for exact de-duplication) and `efris_fdn`;
  - quality: `confidence` plus a `confidence_signals` jsonb;
  - status: `status` (confirmed, needs_review or rejected), `extractor_version` and `prompt_version`.
- `transaction_sources`: a many-to-many link from a transaction to the page, line or bounding box of the source it came from. This is what powers "every number links to its proof".
- `counterparties`: a display name with the number masked as `2567XXXXX123`, plus an HMAC of the phone number so the same counterparty can be linked without storing the raw number.
- `categorization_rules`: per-business rules learned from the owner's corrections.
- `inbound_messages` / `outbound_messages`: idempotency, plus WhatsApp cost tracking.
- `share_links`: the token is stored only as a hash, with expiry, revocation and an access log.
- Background jobs run on pgmq queues; nothing is scheduled with Vercel Cron.

## 4. Security design (the threat model in Stage A turns this into a checklist)
- **Tenant isolation**
  - RLS on every table, using a `SECURITY DEFINER` helper `is_member(business_id, roles[])`.
  - pgTAP tests prove that cross-tenant reads and writes fail for each of the 4 roles (owner, staff, accountant, sacco_viewer).
  - Supabase security advisors must be clean.
- **Identity**
  - Accounts start on the web (email + password or Google); WhatsApp is connected afterwards with a code sent from the phone and a Yes in the chat (ADR-0023).
  - The admin area needs TOTP two-factor login and an admin role claim.
  - Sessions use HttpOnly, Secure, SameSite=Lax cookies.
- **Inbound endpoints**
  - WhatsApp: verify `X-Hub-Signature-256` over the raw body with a constant-time comparison.
  - Internal endpoints: an HMAC with a timestamp, so old requests can't be replayed.
  - Payments: treat a callback as a trigger and verify it with a GET status call.
  - Everything: rate limits (a Postgres counter per phone, IP and business) and limits on upload size and type.
- **Personal data**
  - Storage buckets are private; files are opened with signed URLs that expire in 60 s.
  - Raw statements are deleted N days after a successful parse (N set in config).
  - Phone numbers are masked plus HMAC-hashed.
  - A redacting logger means no message bodies or phone numbers ever reach logs.
  - Deletion: "delete my data" finishes within 7 days, and consent records are versioned.
- **AI-specific**
  - Documents are untrusted input. The model has no tools and returns only a structured schema; its output is never treated as instructions.
  - Amounts are checked by reconciliation, not taken on trust.
  - A daily spend cap and alert, plus a spend limit set on the Anthropic key.
- **Web**
  - A strict Content Security Policy with nonces, HSTS, `frame-ancestors 'none'`, and an Origin check on mutating requests.
  - Share pages have `noindex`, and their PDFs carry a watermark naming the recipient.
- **Operations**
  - Secrets live only in environment variables and are validated with Zod at boot.
  - Separate keys per environment.
  - Supply chain: Dependabot, `pnpm audit` and GitHub Actions pinned to exact commits.
  - `audit_log` is append-only (no update or delete permissions).
  - Backups: daily on Supabase Pro, plus a weekly encrypted `pg_dump` from GitHub Actions.

## 5. AI reading engine (checked against the claude-api skill)
- **Order of attempts:**
  1. deterministic parser (MTN and Airtel CSV or PDF text);
  2. rules;
  3. `claude-haiku-5-5` (USD 0.10 in / 0.50 out per million tokens, for prompts up to 100K tokens);
  4. a retry on `claude-sonnet-5-5` (USD 2 / 10), with server-side refusal fallbacks;
  5. the review queue.
- **Valid JSON:** `client.messages.parse()` with `output_config.format: zodOutputFormat(Schema)` from `@anthropic-ai/sdk/helpers/zod`, then checked again with Zod on our side. Forced `tool_choice` returns a 400 on Sonnet 5.5, so it isn't used. Haiku has no server-side refusal fallback, so a refusal goes to the review queue.
- **Reconciliation:** opening balance + money in − money out = closing balance, and every line's running balance is checked. A statement that fails is flagged as a whole and never silently accepted.
- **Cost controls:**
  - prompt caching on the stable system prompt and category list, with per-business rules placed after the cache breakpoint;
  - the Message Batches API (50% off) for the monthly report comments;
  - images resized with `sharp` to fit Claude's high-resolution tier ([ADR-0011](adr/0011-receipt-image-size-high-res-tier.md)); the B14 eval may lower this;
  - PDFs: text extraction first, and the PDF-to-Claude document input only for scanned pages.
- **Measuring changes:** each prompt has a version, and each transaction records the prompt version it came from. A CI eval gate blocks prompt changes that fall below 98% on amounts and dates or 85% on categories.

## 6. Delivery: stages, gates and small features
Rules for every feature:
- One feature ID = one branch = one PR.
- Each PR ships with tests and an evidence entry in `memory.md`.
- A feature is "done" only when its "done when" condition is shown with output (test logs, screenshots, or links to Figma frames).

### Stage A: design the logic before any code (ends at Gate A, your approval)
| ID | Feature | Output |
|---|---|---|
| A1 | Bootstrap docs | `git init`, `CLAUDE.md` (rules + session protocol), `memory.md`, `docs/BUILD_PLAN.md` (this plan), ADR template |
| A2 | Domain and ledger | `docs/architecture/domain.md` + ERD; transaction kinds, transfers, de-duplication keys, tax-year rules |
| A3 | Flows and state machines | FigJam board: architecture, message pipeline, OTP login, payment, share-link sequences; state machines for transaction, job and subscription |
| A4 | Threat model | `docs/security/threat-model.md` (STRIDE per trust boundary → controls checklist) |
| A5 | AI pipeline spec | extractor contracts, confidence formula, reconciliation, prompt versioning, eval metrics, cost budget per customer |
| A6 | ADRs | monorepo; Hono on Vercel now and Docker later; pgmq + pg_cron; JWT-scoped RLS; OTP via the SMS hook; payment adapter (manual during the pilot); EU data region; integer money |

### Stage D: Figma design (Gate D1 = you pick a direction; Gate D2 = you approve the screens)
| ID | Feature | Output |
|---|---|---|
| D1 | Research moodboard | headless-Chrome captures from the free galleries + your 4 references → Figma page `00 Research`, with notes on which *flows* to borrow (OTP onboarding, transaction lists, receipt review, consent-based sharing, WhatsApp interactive messages) |
| D2 | Product brief and directions | impeccable `init` → `PRODUCT.md`; design-taste-frontend deals 3 directions → 3 Figma style tiles (type, palette, hero, one dashboard fragment). **Gate D1** |
| D3 | Foundations | Figma variables: colour, type scale (fonts with tabular figures for money, self-hosted), 4 pt spacing, radii, elevation; contrast checked to WCAG AA |
| D4 | Icon system | 24 px grid, 1.5 px stroke, round caps. Common UI glyphs redrawn to this spec on open-licence geometry (Lucide ISC / Phosphor MIT). About 20 custom domain icons: MoMo statement, EFRIS receipt, voice note, wallet, cash, SACCO, loan pack, tax, expiring share, consent, review, language. Variants at 16/20/24; SVG export |
| D5 | Components | buttons, OTP field, money display, transaction row, category chip, confidence badge, source-proof viewer, stat tile, chart primitives, WhatsApp message mock-ups, plus empty, loading, error and offline states |
| D6 | Screens | landing (1440 + 390); dashboard designed for phones first (390 + 1280): sign-in, home, transactions, transaction detail with proof, needs-your-help queue, reports, tax estimate, loan pack + sharing, team, settings and delete data, billing; lender share page; admin |
| D7 | WhatsApp flows | clickable Figma prototypes: onboarding + consent, statement → summary, unsure item with 3 buttons, Monday summary template, payment reminder |
| — | Review | impeccable critique + accessibility review before presenting. **Gate D2: frontend code starts only after this** |

**Rules against generic "AI" design:** no fake logo bars, testimonials or "10,000+ users"; no invented statistics, gradient blobs or emoji. Copy is plain English, and Luganda copy is reviewed by a native speaker.

**What makes Kitabo stand out (each is designed in):**
1. Proof behind every number (tap to see the crop of the receipt or statement line).
2. A "balances match your MTN statement" badge.
3. Zero-typing capture, including Luganda voice notes.
4. Expiring, revocable, watermarked loan packs with an access log.
5. Tax with records versus without, with rules dated by when they apply.

### Stage B: backend (starts after Gate A, in parallel with Stage D)
| ID | Feature | Done when |
|---|---|---|
| B01 | Monorepo skeleton, env validation, `/health`, CI (lint, typecheck, test, Docker build) | both apps deploy as Vercel previews; CI green |
| B02 | Local Supabase, trimmed for 8 GB RAM (`supabase start -x studio,realtime,…`), via the pinned `pnpm db:*` scripts; pgTAP harness | `supabase test db` runs |
| B03 | Schema 1: businesses, memberships, consents, audit_log + RLS | cross-tenant pgTAP tests pass for all 4 roles |
| B04 | Schema 2: accounts, sources, transactions, transaction_sources, categories, counterparties, rules + RLS | same as B03, plus Supabase advisors clean |
| B05 | `packages/domain`: money, dates, tax calculator from `tax.json` | tests at band edges (10/30/50/80/150M) and the PDF's examples (40M saves 70k; 120M pays 640k vs 900k) |
| B06 | API foundation: Hono, JWT check, user-scoped DB client, errors, request IDs, redacting logger, rate limits, headers (OpenAPI deferred to the first F routes, s17) | contract tests; log-redaction test |
| B07 | Job system: pgmq, pg_cron drain, signed internal endpoint, backoff, dead-letter queue | tests for retry, replay rejection and idempotency |
| B08 | `packages/ai` client: structured output, `ai_usage` cost log, cache layout, refusal handling, spend cap | unit tests with recorded responses |
| B09 | MTN MoMo CSV parser + reconciliation | **needs 5 real anonymised statements**; balances reconcile |
| B10 | MTN MoMo PDF parser | same |
| B11 | Airtel Money CSV and PDF parsers | same |
| B12 | Fallback line extractor (Haiku) | evals |
| B13 | Text and SMS extractors (English and Luganda amounts such as "300k") | evals |
| B14 | Image extractor: resize, vision, EFRIS number, bounding box for the proof crop | evals |
| B15 | Categoriser: rules → learned rules → Haiku, plus the confidence formula | category accuracy ≥ 85% in evals |
| B16 | De-duplication and linking (exact `external_ref`; fuzzy receipt ↔ statement match) | tests |
| B17 | Eval harness + CI gate | `pnpm evals` prints accuracy and cost |
| B18 | WhatsApp webhook + Messenger adapter + outbound cost log | signature tests; repeated delivery saved once |
| B19 | Onboarding state machine + consent | conversation tests |
| B20 | Media pipeline → extraction job → batched summary reply | end-to-end on the WhatsApp test number |
| B21 | Review loop with buttons; corrections become rules | tests |
| B22 | Voice notes through Sunbird (check OGG/Opus support; convert the format if needed) | a sample Luganda note is transcribed |
| B23 | Auth: web accounts (email + password, Google), web setup, Connect WhatsApp; admin TOTP (ADR-0023) | login end to end |
| B24 | Monday summary job (08:00 EAT) using an approved template | job test plus a real send |
| B25 | Monthly P&L and cash-flow PDF; Sonnet comment via Batches | figures match the domain tests |
| B26 | Loan pack + share links (hashed token, expiry, revoke, watermark, access log) | revoked link returns 410; access is logged |
| B27 | Billing: trial, subscription states, manual mark-paid during the pilot, `PaymentProvider` (gateway or MTN sandbox) | callback spoof test fails safely |
| B28 | Admin API: costs per customer, review queue, failed-job retry, WhatsApp alerts | tests |
| B29 | Delete my data, delete my account (WhatsApp command + API, 3 days to cancel, finished within 7 days, ADR-0027; lenders told by email, ADR-0028) | rows and files gone; the sign-in account stays or goes as asked; audit entry kept; SEC-49 test passes |
| B30 | Sentry + PostHog (no personal data) + uptime check | events visible |

### Prototype 2: features rivals already have (added 2026-12-24)
Fourteen features from the user's competitor benchmark, plus two POS features the user added the same day (B39, B40). Why each one is useful, the evidence and the order: [research/prototype-2-features.md](research/prototype-2-features.md). B09, B10, B13, B14, B24–B27, F07 and F16 keep their rows; B31–B40 are new. Each gets its own plan, and a blocked one only when its blocker is gone.

| Order | ID | Feature | Done when | Blocked by |
|---|---|---|---|---|
| 1 | B24 | Monday summary | as above | live step; Meta's template category (V213) |
| 1 | B31 | Answers to owner questions in chat (text and voice) | an owner's question gets the right figure once; staff get none | B24 merged |
| 1 | B32 | Customer credit book with reminders the owner forwards. Own table, never `transactions`; a sale is booked only when the customer pays; Kitabo never messages the customer | a credit sale leaves sales unchanged; a payment typed and then seen in a statement counts once | its ADR; a paid key for free wording |
| 2 | B09, B10, B13 | MTN statements and the 3 missing SMS types, from real samples only | as above | Q10, Q35 |
| 2 | B14 | Receipt photos: amount, date and supplier first, EFRIS number optional (V220) | as above | Q11; paid Anthropic key |
| 2 | B33 | Currency on every row, then any PDF with payments in it | a foreign amount is never booked as UGX; Q46's PDF is read | paid key for the reading part (Q46, Q53) |
| 2 | B25, B26 | Monthly P&L, loan pack, share link, on B31's totals | as above | B31; one lender to test with (Q63) |
| 2 | B27 | Billing in UGX, starting with payments marked paid by hand | as above | Q12, Q18 |
| 2 | B34 | Accountant export: CSV that Zoho Books and QuickBooks import (V224) | both formats checked; a cell that starts a formula is neutralised | document sending or a web screen |
| 2 | B35 | Staff record sales from their own phones; the owner invites and removes them | a removed number can record nothing; staff see no reports | an invitation route (screen: F12) |
| 2 | B39 | Daily cash close: the owner or staff sends the day's cash sales in one message; cash sales already sent that day aren't counted twice; the day's total goes to the owner only. No evening reminder at first (it can need a paid template) | one message books the day's cash once, also when sent twice or after single cash sales | B31; B35 for staff; Q106 |
| 3 | B36 | Invoices and receipts from chat, forwarded by the owner, marked "not an EFRIS receipt" | an unpaid invoice sits in the credit book, not in sales | B32; document sending |
| 3 | B37 | Tax watch near 30M, 50M, 80M and 150M | no figure is shown from unverified bands | Q1, Q3, Q101 |
| 3 | B38 | Light stock counts, no valuation | — | pilot shops asking for it |
| 3 | B40 | Full till: items with prices, quantity per sale, a selling screen. The second POS feature, after B39 | — (its plan sets this) | B39 in use, B38's item list, Figma screens, pilot answers (Q107) |
| 3 | F07, F16 | Transaction proof and lender page on the web | as in Stage F | F01, F02 |

Not planned: payroll, double-entry accounting, lending Kitabo's own money, USSD, a Nigeria launch.

### Stage F: frontend (only after Gate D2)
- **F01** Tokens from Figma variables, self-hosted fonts and the icons package.
- **F02** UI primitives built from the Figma components (`get_design_context` per node), with a dev-only preview route.
- **F03** Landing page, built with design-taste-frontend: `inspect.mjs` and screenshots at 390, 768 and 1440 px.
- **F04** Sign-in.
- **F05** Home.
- **F06** Transactions.
- **F07** Transaction detail and proof viewer.
- **F08** Needs-your-help queue.
- **F09** Reports.
- **F10** Tax.
- **F11** Loan pack and sharing.
- **F12** Team.
- **F13** Settings, English/Luganda and delete data.
- **F14** Billing.
- **F15** Admin.
- **F16** Lender share page.

Every screen gets an impeccable audit and polish, a WCAG AA check, and the speed budget of ADR-0052 (Lighthouse mobile ≥ 90; at most 20 KB of our own gzipped JS per dashboard route).

### Stage L: launch hardening
- **L1** Security review (`/security-review`, `/code-review`, RLS audit).
- **L2** Load test: 200 fake businesses, each sending a statement and 20 photos.
- **L3** Backups and a restore drill.
- **L4** Draft privacy policy and terms for a lawyer.
- **L5** Launch checklist. Before the first real shop: a data protection officer named and trained, and Kitabo registered with the Personal Data Protection Office (ADR-0028, V137).
- **L6** The Docker compose stack tested on a VPS (when you're ready).

## 7. `memory.md` (repo root) and the session protocol in `CLAUDE.md`
Replaced on 2026-12-14 by the layout in [ADR-0014](adr/0014-agent-context-layout.md) (proposed). The live description is [CLAUDE.md](../CLAUDE.md) → "Where truth lives" and "Session protocol":
- `memory.md` is now a status board of up to 8 KB (Now, Last session, feature registry), imported into every session.
- Facts and open questions moved to [facts.md](facts.md), and the session log to [history/sessions.md](history/sessions.md).
- Per-feature reading lists are in [context-map.md](context-map.md), and plans live in `plans/<ID>-<slug>.md`.

The rules from the PDF still carry over (integer money, the 0.8 confidence threshold, country packs, masking, "estimate, not tax advice", replies under 600 characters, the bot does bookkeeping only). They are now CLAUDE.md's invariants and product rules.

## 8. Verification
- **Every PR:** `pnpm lint && pnpm typecheck && pnpm test`, `supabase test db` (RLS), `pnpm evals` when AI code changed, and the Docker image build.
- **Frontend:** Playwright end-to-end tests for sign-in, transactions and sharing; screenshots at 390, 768 and 1440 px compared with the approved Figma frames.
- **Full prototype check:** on the WhatsApp test number, onboard, send a real anonymised MTN statement and a receipt photo, and confirm:
  - the summary reply is correct and the balances reconcile;
  - the dashboard shows each transaction with its proof crop;
  - the tax estimate matches the domain tests;
  - a share link opens, then returns 410 after revoking;
  - "delete my data" works;
  - Supabase advisors are clean;
  - the `ai_usage` cost per customer is under UGX 5,000.

## 9. What I need from you along the way
- **Before B01:** accounts for GitHub, Supabase, Vercel, Meta for Developers (WhatsApp test number), an Anthropic Console key with a spending limit, and Sunbird AI. You enter keys only in `.env.local` and Vercel settings, never in chat.
- **Before B09–B17:** 5 MTN and 5 Airtel statements plus 20 receipt photos from the pilot, anonymised. Parsers built on guessed formats would be unreliable, so these come first.
- **Optional:** a screenshot of the Dribbble "Kept" shot, a native Luganda speaker to review copy, and your own product photos later.

## First steps once you approve
A1, then A2–A6 (docs and a FigJam board, using Figma file tools after `create_session`), then **Gate A**. After that, D1–D2 run in parallel with B01–B05.
