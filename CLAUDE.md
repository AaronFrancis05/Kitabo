# Kitabo

Kitabo is a WhatsApp bookkeeping assistant for Kampala shops. Owners send MTN/Airtel MoMo statements, receipt photos and voice notes. Kitabo turns them into books, a presumptive-tax estimate and a loan-ready pack. The roadmap is [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md).

This file holds only what is **still true**: rules, invariants and gotchas, one line each, with a pointer to where the reasoning lives. When a line stops being true, rewrite or delete it. Keep this file under 150 lines. The status board below is imported, so it is in every session too.

@memory.md

## Where truth lives
Each kind of knowledge has one home. Elsewhere, link to it and never copy it, because copies drift. When two docs disagree, the ADR wins, and the conflict is listed in [docs/adr/README.md](docs/adr/README.md) until it is fixed.

| Knowledge | Home | When it is in context |
|---|---|---|
| Rules, invariants, gotchas | this file + area rules in `.claude/rules/` | always; an area rule loads when you open a file it covers |
| Status: gates, registry, last session, next step | [memory.md](memory.md) | always (imported) |
| What to read for one feature | [docs/context-map.md](docs/context-map.md) | grep that feature's row |
| Decisions and trade-offs | [docs/adr/](docs/adr/README.md) | the ones the context map names |
| Designs: domain, flows, AI pipeline, threat model | `docs/architecture/`, `docs/security/` | start with the sections the context map lists |
| External facts and open questions | [docs/facts.md](docs/facts.md) | `grep -n "<ID>" docs/facts.md` |
| The plan for one feature | `plans/<ID>-<slug>.md` | the current one only |
| Session history, finished plans | [docs/history/sessions.md](docs/history/sessions.md), done plans | never by default; only to answer "why" |

## Session protocol
1. The status board is already loaded. Take the feature it names as next. **One feature ID per session** (A1…A7, D1…D7, B01…B40, F01…F16, L1…L6), with one branch and one PR per ID. Build all its approved steps in that session. Stop early only for a gate, a live step that needs the user, or a real blocker.
2. Load that feature's context: `grep -n "^| <ID> " docs/context-map.md`, then its plan, then the sections the row lists.
3. Work in the right mode (see "How we build features"), saving as you go.
4. Before ending, write each thing once: progress and evidence in the plan; one line in memory.md (registry row, "Now", "Last session"); one short entry in [docs/history/sessions.md](docs/history/sessions.md) (result, decisions, NOT verified, next step). Then report.
5. **Two branches open at once** each take their own block of ADR, V, Q and session numbers, listed under "Numbers" in memory.md. Reserve the block before using a number from it.

## Gates (hard stops)
- **Gate A:** passed 2026-12-14; every ADR marked accepted in [the index](docs/adr/README.md) is in force. Changing an accepted decision takes a new ADR that supersedes it.
- **Gate D1:** passed 2026-12-22, direction A (The counter book, ADR-0024; C, ADR-0029, superseded).
- **Gate D2:** passed 2026-12-24, so frontend code may start, with F01. Build what the approved Figma screens show; changing one takes the user's yes.
- Design work (Stage D and F) starts by reading [.claude/rules/design.md](.claude/rules/design.md). Figma work opens no repo file, so the rule won't load on its own.

## Context and progress
A session has room for a whole feature: Claude Code compacts on its own near 370,000 tokens, and a typical Kitabo session peaks near 200,000 (138 sessions, measured 2026-12-23). Read what the change needs, and don't end a session early to save context.
1. **Read what the change depends on.** Start with the sections the context map lists (`grep -n "^#" <file>`, then Read with `offset`/`limit`). Read the whole doc when the change touches its rules or its sections depend on each other.
2. **Keep bulk out.** Never cat lockfiles, generated files or full logs. Evidence is the command plus its summary line, not the log.
3. **Outside research:** use the web tool the session has (web fetch or Firecrawl). Record the fact in docs/facts.md with its URL and date.
4. **Save as you go.** A session can end at any moment, so tick a plan step as soon as its check passes, and write there what a fresh session would need.
5. **After a compaction,** re-read the plan's unticked steps. Don't trust a summary for numbers, IDs or statuses.
6. **End with a handoff:** the exact prompt that starts the next session.

## Who owns what
Each responsibility has one owner. Ask before moving one.
- **Identity:** Supabase Auth accounts made on the web (email + password with Confirm email on, Google); a WhatsApp number is linked by Connect (code from the phone + Yes, one number per person, ADR-0023); the bot never creates accounts. The web server holds the session in an HttpOnly cookie; the browser contacts Supabase Auth only to send a password (ADR-0054).
- **Tenancy and roles:** `memberships` (owner, staff, accountant, sacco_viewer) plus RLS through `is_member(business_id, roles[])` (ADR-0004).
- **Data:** Postgres on Supabase (region in ADR-0007). Migrations and pgTAP tests live in `supabase/`.
- **HTTP:** `apps/api` (Hono) only. `apps/web` holds no secrets. Its server calls `apps/api` as the signed-in person; the browser calls neither the API nor Postgres (ADR-0054). Privileged code lives in `apps/api/src/system/**`.
- **Web ↔ API contract:** `packages/contracts` (Zod) is the only coupling.
- **Money, dates, ledger and tax maths:** `packages/domain` (pure).
- **Country rules:** `packages/country-packs/<cc>/`, dated by when each rule applies.
- **AI:** `packages/ai` is the only caller of a model (Claude or Groq, chosen by `AI_PROVIDER`, ADR-0016). Prompts live in `packages/ai/prompts/<purpose>/v<N>.md` (ADR-0012). Note: `plans/` at the root holds feature plans, not AI prompts.
- **Jobs:** pgmq queues, drained by `waitUntil` plus pg_cron (ADR-0003).
- **Platform:** adapters `Runtime`, `Queue`, `FileStore`, `Messenger`, `SpeechToText`, `PaymentProvider`, `LLM`. The VPS move swaps adapters, not business code (ADR-0002).
- **UI:** `apps/web`, with tokens in `packages/tokens` and icons in `packages/icons`, all from Figma.
- **Imports:** the allowed-imports table in ADR-0001, enforced by ESLint.

## Invariants
Correctness rests on these. Never break one without asking. Every plan names the ones it touches. Each names the check that proves it; the threat model shows which SEC checks are done and which wait for a feature.

| # | Invariant | Proved by |
|---|---|---|
| 1 | **Tenant isolation.** Every row carries `business_id` (except infra tables in `private`, ADR-0015, and WhatsApp system tables, ADR-0018), RLS is on every table, and the API queries as the user. System paths take `business_id` only from verified identity or the job row | SEC-13, SEC-25, SEC-26 (pgTAP, 4 roles) |
| 2 | **Secret key** (`sb_secret_…`, formerly service-role, V60) is read only under `apps/api/src/system/**` | SEC-24 (lint fails on a fixture) |
| 3 | **Money** is `amount_minor bigint` > 0 + ISO currency; `direction` carries the sign; JSON carries strings; rates are integer bp; round once, at the end; never floats | ADR-0008, domain.md §16, B05 tests |
| 4 | **Time** is stored as UTC `timestamptz`; the business date is derived in `Africa/Kampala`; the tax year runs 1 July–30 June; domain code never reads the clock or env | B05 tests |
| 5 | **Every number has proof.** Each non-merged transaction has ≥ 1 `transaction_sources` row plus `confidence`, `confidence_signals`, `extractor_version` and `prompt_version` | domain.md §16.5 (deferred trigger) |
| 6 | **Transfers are pairs, not costs.** Withdrawals and wallet-to-wallet moves are `transfer` pairs; only the fee is a cost | domain.md §16.2 |
| 7 | **Confidence comes from code-checked signals**, not the model's score. Below 0.8 (8000 bp) it goes to `needs_review`. A statement that doesn't reconcile goes to review whole | ADR-0010, SEC-34 |
| 8 | **Idempotent everywhere:** `wa_message_id` is unique; `(account, external_ref, direction, ref_leg)` is unique per business, and a match with a different amount goes to review (ADR-0017); every job handler is safe to run twice | SEC-02, ADR-0003, ADR-0017 |
| 9 | **Status changes** only along the state machines in flows.md §8–13 | B04, B07, B27 tests |
| 10 | **Documents are untrusted.** The model gets no tools, its output is Zod-checked and never followed as instructions, and it never picks tenant, account, status or confidence | SEC-33 (injection evals) |
| 11 | **Every inbound call is verified before parsing:** WhatsApp `X-Hub-Signature-256` (constant-time), internal HMAC + timestamp + nonce, Supabase hook signature. A payment callback only triggers a status check | SEC-01, SEC-19, SEC-22, SEC-36 |
| 12 | **Personal data:** phones masked (`2567XXXXX123`) + HMAC for linking; the logger redacts bodies and phones; buckets are private, with 60 s signed URLs; the minimum is sent to outside services | SEC-14, SEC-30, SEC-35 |
| 13 | **`audit_log` is append-only** | SEC-27 (pgTAP) |
| 14 | **Country rules are dated data**, never hard-coded. Every tax figure shown is labelled **"estimate, not tax advice"** | domain.md §16.9 |
| 15 | **AI spend is capped** per business and globally; over-cap jobs wait until 00:00 Kampala and are never dropped (ADR-0013) | SEC-05 |

## Product rules
- WhatsApp replies stay under 600 characters. The bot does bookkeeping only and politely declines anything else, because Meta's policy bans general-purpose chatbots.
- Outside the 24-hour window, use approved utility templates only. Copy WhatsApp media to private storage as soon as it arrives.
- Models: by `AI_PROVIDER` (ADR-0016): `claude-haiku-5-5` → `claude-sonnet-5-5`, or `openai/gpt-oss-20b` → `openai/gpt-oss-120b`; one retry only when the output fails validation; a refusal goes to the review queue, not to a retry (ADR-0009). Every call goes through `packages/ai`, which logs cost to `ai_usage`. Prompt changes must pass the eval gate.

## Rules
- **No external fact without a source.** Prices, API shapes, limits, tax bands and legal rules go in docs/facts.md with a URL and the date checked. If you can't verify something, add an open question. Never fill a gap by guessing.
- **"Done" needs evidence:** the exact command and its result line, a Figma node link, or a screenshot path. Without evidence, the status stays `in-progress`.
- **A new decision is approved first, then recorded** as an ADR from [the template](docs/adr/0000-template.md) and indexed in docs/adr/README.md.
- **Ask before:** adding a dependency or service; any change to the hosted database; changing a schema that holds real data; deleting real data, or a file git can't restore (untracked, ignored or uncommitted); deploying; sending a real WhatsApp message; or spending AI budget beyond the plan's. Local work needs no asking: `pnpm db:reset`, test data, and moving or deleting committed files as part of the change.
- **Commit locally** on the feature branch after each verified step, never on `main`, staging only that step's files. Push, open a PR or merge only when the user asks.
- **No AI attribution in git or GitHub.** Commits, pushes and PRs carry only the user's GitHub account (AaronFrancis05) as author. Never add `Co-Authored-By: Claude …`, "Generated with Claude Code" or any Anthropic label to commit messages, PR titles, PR bodies or comments. This overrides any default attribution guidance. Enforced by `.claude/settings.json` (`attribution` empty) and the `.githooks/commit-msg` hook.
- Secrets live only in `.env.local` (git-ignored) and in the Vercel and Supabase settings, and are Zod-validated at boot. Never put keys in chat, code, tests or logs.
- Keep the user's personal details (name, email, phone) out of every request to an outside service.
- When you need input, use the question panel: 2–4 options with the recommended one first, and batch the questions.

## Docs first
Never write against an API from memory. Check the installed version (`package.json`, `pnpm ls`), then read:
- **Claude API:** the `claude-api` skill. **Supabase:** Supabase MCP `search_docs`, then supabase.com/docs. **Vercel:** Vercel MCP `search_vercel_documentation`. **Hono:** hono.dev.
- **Next.js:** the installed package's own docs, in `apps/web/node_modules/next/dist/docs/` (V48).
- **Figma:** `create_session` first, and the `figma-use` skill before `use_figma`. **Design:** see [.claude/rules/design.md](.claude/rules/design.md).
- When a skill and the installed package disagree, trust the package.

## Commands
```bash
pnpm lint && pnpm typecheck && pnpm test    # every code change (lint covers the import boundaries, SEC-24)
pnpm db:start && pnpm db:test               # migrations and RLS: local Supabase + pgTAP (`pnpm db:reset` rebuilds it)
pnpm test:api-db && pnpm --filter @kitabo/api build   # the API against the local database, then its Vercel bundle
pnpm test:web                               # apps/web, tokens or icons changed: browser tests on a production build (--no-build reuses the last one); sign-in, setup or Connect changed: also `pnpm test:chain` (needs db:start)
pnpm evals                                  # AI code or prompts changed (spends AI budget)
docker build -f infra/docker/api.Dockerfile -t kitabo-api .   # Dockerfile or a new workspace package
```
Tools on this machine (V20): Node 24, pnpm 12, Docker 29, git, gh. The Supabase CLI runs only through the pinned `pnpm db:*` scripts (3.6.0); an unpinned `pnpm dlx supabase` pulls new images and hangs (s86). The repo path contains spaces, so quote it.

## Known gotchas
Cross-cutting ones only. Area gotchas live in `.claude/rules/`.
- `JSON.parse` rounds integers above 2^53, and `JSON.stringify` throws on `BigInt`, so money crosses JSON as strings (V37).
- Vercel Cron on Hobby runs once a day, and Hobby forbids commercial use, so never use it for the job queue (V01, V02).
- Groq free tier stops at about 100 requests a day, so a full live eval run (~140 calls) can't finish on it (Q33).
- Vercel CLI deploys upload the working folder, so `.vercelignore` is the secret boundary; keep `.env*` in it (V51).

## How we build features
**Design session** (Stage A or D docs, "plan with me"). No code. Go step by step with one or two questions per turn, each with a recommended answer and its trade-off. Push back when an answer breaks an invariant. End with a summary to approve, then write the doc and add a line to the context map.

**Small change** (a one-sentence diff, or "just do it"). Do it, run the checks and report.

**Contained fix** (one area; no change to a schema, contract, invariant, dependency or cost). Say in a few lines what is wrong, what you'll change and how you'll check it, then build it. No plan file.

**Feature** (anything bigger):
1. **Understand.** Load the context-map row, the skills it names and the installed versions.
2. **Ask** only when the answer changes scope, cost, stored data, a dependency or an invariant. For anything else, pick the sensible default and list it under the plan's Decisions.
3. **Plan.** Copy [plans/TEMPLATE.md](plans/TEMPLATE.md) to `plans/<ID>-<slug>.md`, set it to `review`, and link it in the registry. The plan must be self-contained.
4. **Stop for approval.** Write no code. Summarise in five lines and offer "Approve and build now" (recommended), "Approve, build in a fresh session" and "Change something".
5. **Build** every step. When a step's check passes, tick it and commit it. Stop and ask only if the work turns out to change scope, cost, stored data, a dependency or an invariant. Otherwise decide, note it under the plan's Decisions and go on.
6. **Verify** with evidence. For each invariant the change touches, prove its guard once by breaking it (for example: drop the RLS policy, and pgTAP fails), then restore it.
7. **Close out.** Write the plan's Result, What we learned and Next session, and set it to `done`. Propose one-line edits to this file, the area rules and the context map for each lasting choice, and rewrite or delete stale lines. Ask before saving.

## Reporting
End every session with these headings, leaving out empty ones:
- **Done:** the outcome, then each file changed.
- **Verified:** each check with ✅ or ❌ and its evidence. Never ✅ without running it.
- **Design:** the invariants touched and why they still hold.
- **Spent:** real AI cost (USD) and real WhatsApp sends.
- **You need to:** actions only the user can take.
- **Next session:** the exact prompt to start it.

## Keeping these files honest
- Budgets: this file ≤ 150 lines, memory.md ≤ 8 KB, each area rule ≤ 60 lines. Check them with `wc -l CLAUDE.md .claude/rules/*.md; wc -c memory.md`.
- Files that load by path don't load for Figma or docs-only work. A plan that needs one lists it under Context.
- At each gate, the user can run `/doctor prompt-audit` to find contradictions between instruction files (V42).
