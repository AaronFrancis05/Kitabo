# Architecture decision records

Each ADR records one decision, the options weighed and how we'll know it held. New ADRs start from [0000-template.md](0000-template.md). An ADR is **proposed** until the user approves it, then **accepted**. A later ADR that replaces one marks the old one **superseded**.

| ADR | Decision | Status | Features | Related docs |
|---|---|---|---|---|
| [0001](0001-monorepo-pnpm-workspaces.md) | One pnpm-workspaces monorepo with strict import rules | accepted 2026-12-14 | B01 | BUILD_PLAN §2 |
| [0002](0002-hono-api-vercel-now-docker-later.md) | Hono API: Vercel Functions now, Docker on a VPS later | accepted 2026-12-14 | B01, B06, L6 | flows.md §1 |
| [0003](0003-jobs-pgmq-pg-cron.md) | Background jobs on pgmq, drained by `waitUntil` plus pg_cron | accepted 2026-12-14 | B07 | flows.md §2, §7 |
| [0004](0004-user-scoped-db-access-jwt-rls.md) | The API queries as the signed-in user (JWT + RLS) | accepted 2026-12-14 | B03, B04, B06 | threat-model SEC-13, SEC-24 to SEC-29 |
| [0005](0005-otp-via-send-sms-hook-whatsapp.md) | Web sign-in codes via the Send SMS hook to a WhatsApp template | superseded by 0022 (2026-12-22) | B23 | flows.md §4; SEC-19, SEC-21 |
| [0006](0006-payment-provider-adapter-manual-pilot.md) | `PaymentProvider` adapter; manual confirmation in the pilot | accepted 2026-12-14 | B27, B28 | flows.md §5; SEC-22, SEC-23 |
| [0007](0007-data-region-eu-frankfurt.md) | Data in Supabase Frankfurt (`eu-central-1`), API next to it | accepted 2026-12-14 | B01, B02 | BUILD_PLAN §2 |
| [0008](0008-integer-money-minor-units.md) | Money as `bigint` minor units; strings in JSON | accepted 2026-12-14 | B04, B05, B06, B13 | domain.md §1, §12 |
| [0009](0009-model-routing-haiku-first.md) | Haiku first; Sonnet only for invalid output; refusals to review (P5) | accepted 2026-12-14; model names amended by 0016 | B08 | ai-pipeline.md §5.1 |
| [0010](0010-confidence-from-code-checked-signals.md) | Confidence from code-checked signals, integer bp (P2, P3, P7) | accepted 2026-12-14 | B15, B17 | ai-pipeline.md §7 |
| [0011](0011-receipt-image-size-high-res-tier.md) | Receipts sized to Claude's high-resolution limits (P1) | accepted 2026-12-14 | B14 | ai-pipeline.md §4.1; BUILD_PLAN §5 |
| [0012](0012-prompt-layout-and-data-minimisation.md) | Shared system prompt; minimum personal data in prompts (P4, P6) | accepted 2026-12-14 | B08, B12–B15 | ai-pipeline.md §5.3, §5.4 |
| [0013](0013-ai-spend-caps-defer-not-drop.md) | Daily AI spend caps; jobs wait, never drop (P8) | accepted 2026-12-14 | B07, B08, B20 | ai-pipeline.md §9.3; SEC-05 |
| [0014](0014-agent-context-layout.md) | Agent context layout: a small always-loaded core, path-scoped rules, the rest read on demand | accepted 2026-12-14 | A7 (every session) | CLAUDE.md; docs/context-map.md; docs/facts.md |
| [0015](0015-infra-tables-without-business-id.md) | Infrastructure tables (rate limits) may omit `business_id`: deny-all RLS, definer function, hashed keys | accepted 2026-12-14 | B06 | CLAUDE.md invariant 1; SEC-04 |
| [0016](0016-llm-provider-switch-groq.md) | LLM provider switch (`AI_PROVIDER=anthropic\|groq`), one routing policy | accepted 2026-12-14 | B08, B12–B17 | ai-pipeline.md §5; facts V67, V68, Q33 |
| [0017](0017-dedup-key-provider-ref-movement.md) | De-dup key = account + provider ID + direction + `ref_leg` (main/fee); merge only on equal amounts | accepted 2026-12-16 | B16 (B09–B11, B13, B20) | domain.md §7; facts V76; CLAUDE.md invariant 8 |
| [0018](0018-whatsapp-identity-bsuid.md) | WhatsApp address = BSUID (phones HMAC + mask); messaging tables are a second `private` class (amends 0015) | accepted 2026-12-16 | B18 (B19, B20, B23, B24, B28, B29) | domain.md §14; facts V82; CLAUDE.md invariants 1, 12 |
| [0019](0019-review-loop-confirm-guess-rules-on-yes.md) | Review loop confirms the guess ([Yes] [No, change] [Not mine]); a rule only on the owner's yes at the 2nd identical answer | accepted 2026-12-17 | B21 (F08) | domain.md §9; flows.md §3; SEC-07; facts V90 |
| [0020](0020-fast-guarded-drain-tick.md) | Guarded 5 s drain tick (kick only when a job is due), `extract` on the webhook kick, 20 s summary debounce (amends 0003 item 4, B20 D5) | accepted 2026-12-18 | Q44 (B07, B18, B20) | flows.md §7; facts V18, V32, V99, Q44 |
| [0021](0021-speech-to-text-sunbird.md) | Voice notes through Sunbird: one saved language per contact, number words read by code, never auto-confirmed, key on Preview only until Q19 | accepted 2026-12-18 | B22 (F07, L4) | ai-pipeline.md §3, §4.3, §7.2, §11; threat-model TB8; facts V100–V103, Q19, Q36 |
| [0022](0022-web-signin-starts-in-whatsapp.md) | Web sign-in starts in WhatsApp: code from the browser, single-use link back, bound to that browser; supersedes 0005 | superseded by 0023 (2026-12-22) | B23 (F04; B26, B29, F12 use the fresh-session guard) | flows.md §4; threat-model TB3; SEC-09, SEC-10, SEC-19, SEC-21, SEC-41; facts V108, V111, Q50 |
| [0023](0023-web-accounts-connect-whatsapp.md) | Accounts start on the web (email + password, Google); WhatsApp connected afterwards by a code from the phone and a Yes; unknown numbers get only a signup link; supersedes 0022 and B19's WhatsApp-first accounts | accepted 2026-12-22 | B23 (F04, F13; B26, B29, F12 use the fresh-session guard) | flows.md §4, §8; threat-model TB3; SEC-09, SEC-10, SEC-19, SEC-21, SEC-41; facts V113–V119, Q51 |
| [0050](0050-messages-kitabo-starts.md) | Any message Kitabo starts goes through one SQL gate (owner's link, opt-in, that message's own switch), checked again at send time | accepted 2026-12-23 | B24 (B27) | flows.md §14; SEC-48; facts V200–V211 |

## Open conflicts
- None open. (ADR-0023 vs CLAUDE.md Identity, `.claude/rules/api.md` lines 9 and 42, BUILD_PLAN §4 lines 73 and 98 was cleared in s90 with the user's yes; flows.md §4, §8 and threat-model TB3 were updated with the ADR.)
- Earlier: (ADR-0022 vs CLAUDE.md Identity, `.claude/rules/api.md` lines 9 and 42, BUILD_PLAN §4 and flows.md §4 / threat-model TB3 was cleared in s86 with the user's yes.)
- Earlier: none open. (ADR-0017 vs the B04 index was cleared in s38: migration `20261216100001_b16_dedup_key.sql` rebuilds `transactions_external_ref` on `(business_id, account_id, external_ref, direction, ref_leg)`; domain.md §7, §8, §15 and CLAUDE.md invariant 8 were fixed in s37.)
- Earlier: (ADR-0016 vs CLAUDE.md, `.claude/rules/ai.md` and ai-pipeline.md §5.1 was cleared in session 23: aip §5.1 and ai.md fixed in B08; the CLAUDE.md "AI" and "Models" lines rewritten with the user's yes on 2026-12-15.)

Earlier: the user approved ADRs 0001–0014 at Gate A on 2026-12-14 (session 6), and the five Stage A conflicts were fixed on the ADR's side:
- BUILD_PLAN §2's "EU region (London or Frankfurt)" now says Frankfurt (ADR-0007); §5's "at most 1,200 px" now says the high-resolution tier (ADR-0011);
- SEC-05 changed from "hard stop → review queue" to "jobs wait" (ADR-0013);
- ai-pipeline.md §9.3 and §11 tell the owner "tomorrow morning" rather than "later today", because capped jobs wait until 00:00 Kampala (ADR-0013);
- flows.md §4 and threat-model TB3 no longer have the hook rate-limit per IP, because the hook never sees the IP (ADR-0005);
- CLAUDE.md says the Sonnet retry is for invalid output, not refusals (ADR-0009).
