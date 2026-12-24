# B08 · packages/ai client (structured output, cost log, caching)

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "After PR #9 is merged: plan B08 (packages/ai client). Load its context-map row and the claude-api skill, write plans/B08-ai-client.md, stop for approval. Start B08 (packages/ai client: structured output, cost log, caching). Load its context-map row, write plans/B08-…md, and stop for approval before writing code." Then: "right now i cant pay for an anthropic api subscription, so you can add a grok api key option too" → "i meant groq" → chose "Env switch, same policy" and `groq-sdk` ([ADR-0016](../docs/adr/0016-llm-provider-switch-groq.md)).
**Builds on:** B05 (domain dates: `nextLocalMidnightWithJitter`), B06 (system DB, logger), B07 (job `Defer`, queues) · **Gate:** none (Gate A passed) · **Branch:** `b08-ai-client`

## Goal

Owners see nothing new yet. What changes: every later AI feature (B12–B15, B22, B25) gets one safe way to call a model, `ai.run()`. The provider is Claude or Groq, set by one env var (ADR-0016). On Claude it asks Haiku first and retries invalid output once on Sonnet; on Groq it asks gpt-oss-20b first and retries on gpt-oss-120b. Either way it sends refusals to review, records the cost of every attempt in `ai_usage`, and stops calling once a shop or the whole service hits its daily spend cap. The job then waits until 00:00 Kampala and is never dropped. Shared system prompts are cached, so all shops share one cache entry.

## Out of scope

- **Real prompts and extractors:** B12 (lines), B13 (text/SMS), B14 (image), B15 (categoriser). B08 ships the loader and one test-only fixture prompt.
- **Phone-number tokenisation (ADR-0012 §3):** B13. It is the first feature that sends document text, and it needs an MSISDN pattern in the UG country pack with a sourced fact. B08 sends no document text.
- **Splitting a chunk on `max_tokens`:** the caller owns chunks. B08 returns outcome `truncated`, and B12/B14 split and call again.
- **Eval harness and the eval gate:** B17.
- **Message Batches** (`batch = true` rows): B25. The column exists now.
- **Alerts:** the 80% and global-100% alerts are log events here (`ai_spend_threshold`). The WhatsApp admin alert is B18, Sentry is B30. The owner's "I'll finish reading these tomorrow morning" reply is B20.
- **Admin cost views:** B28.

## Decisions

Defaults I picked; change any at approval.

- **D1. `ai_usage` lives in `public` with `business_id NOT NULL` and RLS on, with no policy for any user role (deny-all).** Owners don't need cost rows, and B28 reads them through the system path. Writes go only through `private.ai_usage_record(...)` (security definer, `kitabo_definer`, as in B06/B07). Updates and deletes are revoked (append-only, like `audit_log`), with `on delete cascade` from `businesses` so B29 still works.
- **D2. Cap checks are one RPC:** `private.ai_spend_today(p_business_id uuid, p_since timestamptz)` returns the business's and the global `sum(cost_micro_usd)` since 00:00 Kampala. Code works out `p_since` from an injected clock (invariant 4). Indexes are `(business_id, created_at)` and `(created_at)`.
- **D3. Caps are set in env, Zod-validated at boot**, in micro-USD: `AI_CAP_BUSINESS_DAILY_MICRO_USD` (default 500000, i.e. USD 0.50) and `AI_CAP_GLOBAL_DAILY_MICRO_USD` (default 20000000, i.e. USD 20). Changing a cap then needs no deploy, only an env change. `AI_PROVIDER` (`anthropic|groq`, required, no default) picks the adapter. `ANTHROPIC_API_KEY` and `GROQ_API_KEY` are system secrets, read only under `apps/api/src/system/**` (same rule as invariant 2). Only the chosen provider's key is required.
- **D4. Ports and adapters (ADR-0002 `LLM`).** `packages/ai` defines:
  - `LLM`, with an `AnthropicLLM` built on `@anthropic-ai/sdk`, a `GroqLLM` built on `groq-sdk`, and a `FakeLLM` for tests. Each adapter maps its own response to one shared shape: stop kind, parsed JSON, usage, model used;
  - `UsageStore` (`spentToday`, `record`).
  `apps/api/src/system/ai-usage.ts` implements `UsageStore` over the system DB. `packages/ai` keeps to its ADR-0001 imports (`domain`, `country-packs`) plus npm deps.
- **D5. Only `packages/ai` may import `@anthropic-ai/sdk` or `groq-sdk`.** A new ESLint rule enforces it, with a failing fixture for each (this is the "only caller of a model" rule).
- **D6. Prompts:** source files stay at `packages/ai/prompts/<purpose>/v<N>.md` (ADR-0012). `pnpm ai:prompts` compiles them into `packages/ai/src/prompts.generated.ts`, and a test fails if that file is out of date. This works the same under Node type-stripping, vitest and the esbuild Vercel bundle, without a `.md` loader in three places. Front matter is parsed by a strict `key: value` reader, so no YAML dependency.
- **D7. Pricing is dated data:** `packages/ai/pricing.json` holds integer micro-USD per MTok per model, with `effective_from` and a source fact (V05, V06, V09 for Claude; V67, V68 for Groq: cached input at 50%, no cache-write premium), following the country-pack rule (invariant 14 spirit). The cost of each row is Σ(tokens × price) / 10⁶, in `bigint` arithmetic, rounded half-up once (invariant 3). Haiku's > 100K-token tier is priced when total input (uncached + cache read + cache write) is over 100K (Q31). If a fallback model has no price, it is priced at the highest price in the file and logs `ai_price_unknown`, so we over-count rather than under-count.
- **D8. Outcomes:** `ok | invalid | refused | truncated | error`, one `ai_usage` row per attempt (ADR-0009 §7). `run()` returns a discriminated result. It throws only `CapReached { untilMs }`, which the handler maps to B07's `Defer`, and `AiTransportError` after the SDK's own 2 retries, which the job backs off on.
- **D9. Two SDK dependencies:** `@anthropic-ai/sdk` and `groq-sdk` (the user chose `groq-sdk`). Each is pinned to an exact version at step 1 (the latest on npm that day; ask-before-adding rule: **approving this plan approves these two**). The existing `zod` 4.6.7 is reused: `zodOutputFormat` for Claude, and `z.toJSONSchema` for Groq's `response_format`. Step 1 checks that both accept Zod 4. If either doesn't, I stop and ask.
- **D10. One schema style for both providers.** Groq's strict mode needs every property in `required`, with optional fields written as null unions, and `additionalProperties: false` (V67). A helper `defineOutputSchema()` rejects a Zod schema with `.optional()` keys (it requires `.nullable()` instead), so a schema works on both providers. Our own `safeParse` with bounds runs after either provider.
- **D11. Groq stop mapping:** `finish_reason: "stop"` → parse. `"length"` → `truncated`. A content-filter stop → `refused`. A 400 "does not match the expected schema" → `invalid`, which triggers the 120b retry. Q33 covers the exact refusal signal, which step 1 confirms from the `groq-sdk` types and the API reference. A signal we don't recognise → `invalid`, never `ok`.

## Context

- **Invariants touched:**
  - 1: new tenant table;
  - 2: a new secret, read only in system;
  - 3: integer cost maths;
  - 4: Kampala day boundary, injected clock;
  - 8: handlers stay idempotent; a retried job writes new attempt rows, and that is correct because each one was billed;
  - 10: no tools, Zod-checked output;
  - 12: least data in logs;
  - 13: pattern reused, append-only;
  - 15: caps.
- **ADRs:** 0001 (imports), 0002 (adapters), 0003 (jobs/Defer), 0009 (routing), 0012 (prompt layout), 0013 (caps), 0015 (private infra tables), **0016 (provider switch, Groq)**.
- **Doc sections:** aip §1, §5.1–5.3, §9.1, §9.3, §11; dom §15 (`AI_USAGE`, which this extends); thr TB7, SEC-05, SEC-33.
- **Facts:**
  - V05–V13 (models, prices, structured output, caching, SDK retries/timeout);
  - V67, V68 (Groq: models, prices, strict structured output, caching, data retention), Q33 (Groq free-tier limits, refusal signal, training terms);
  - Groq docs: https://console.groq.com/docs/structured-outputs, https://console.groq.com/docs/api-reference#chat-create (read the `groq-sdk` types first at step 1);
  - Q19 (retention terms; doesn't block B08, since no real documents are sent);
  - Q22 (Console spend limit, the user's backstop).
- **Area rules:** `.claude/rules/ai.md`, `.claude/rules/database.md`, `.claude/rules/api.md` (they load by path).
- **Skills and docs:**
  - claude-api skill v2.1.346: `typescript/claude-api/README.md` (caching, refusal fallbacks, errors), `typescript/claude-api/tool-use.md` §Structured outputs (`messages.parse` + `zodOutputFormat`), `shared/prompt-caching.md` (512-token minimum on Haiku/Sonnet 5.5);
  - the installed SDK's own types win over the skill (CLAUDE.md "Docs first").
- **Code read:**
  - `apps/api/src/system/jobs/registry.ts` (`Defer`, `JobContext`, `defineJob`);
  - `apps/api/src/system/index.ts` and `db.ts` (system deps, supabase-js client);
  - `apps/api/src/system/env.ts` (`SystemEnv`);
  - `packages/domain/src/dates.ts` (`businessDate`, `nextLocalMidnightWithJitter`);
  - `eslint.config.js` (`imports()` helper);
  - `supabase/migrations/20261214170001_b06_rate_limits.sql` (definer-function pattern).

## Design

- **Principle:** one choke point. Every model call passes through a single function that checks the budget first, checks every byte the model returns, and writes down what it cost, so no caller can forget any of them.
- **Data:** migration `20261214190001_b08_ai_usage.sql`.
  - `public.ai_usage` columns:
    - `id uuid pk default gen_random_uuid()`;
    - `business_id uuid not null references businesses on delete cascade`;
    - `source_id uuid null references sources on delete set null`;
    - `job_queue text null`, `job_msg_id bigint null`;
    - `purpose text not null`, `attempt smallint not null check (attempt between 1 and 2)`;
    - `model_requested text not null`, `model_used text null`;
    - `prompt_version text not null`, `extractor_version text not null`;
    - `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`: `integer not null default 0 check (>= 0)`;
    - `batch boolean not null default false`;
    - `stop_reason text null`;
    - `outcome text not null check (outcome in ('ok','invalid','refused','truncated','error'))`;
    - `latency_ms integer not null check (>= 0)`;
    - `cost_micro_usd bigint not null check (>= 0)`;
    - `created_at timestamptz not null default now()`.
  - RLS is enabled with no policies, and all privileges are revoked from `anon` and `authenticated`.
  - `private.ai_usage_record(jsonb)` and `private.ai_spend_today(uuid, timestamptz)` are security definer, and `execute` is granted to `service_role` only.
  - pgTAP file `050_ai_usage.test.sql`:
    - 4 roles × select/insert/update/delete on own and other tenant → denied;
    - `service_role` can't update or delete;
    - record → sum round-trip;
    - the sum excludes rows before `p_since` and other businesses (global includes them);
    - check constraints reject negative cost and a bad outcome.
- **Contracts:** none. This is internal to `apps/api` and `packages/ai`; there is no HTTP surface.
- **Flow:** `ai.run({ purpose, promptId, schema, input, businessId, sourceId?, job?, extractorVersion })`.
  1. Load prompt `promptId` from the generated registry. Its front matter names the schema `name@version` and must match `schema`'s declared id, otherwise it is a programming error and throws.
  2. [network call: DB] `usage.spentToday(businessId, since)`. If the business total ≥ cap or the global total ≥ cap, throw `CapReached { untilMs: nextLocalMidnightWithJitter(now, "Africa/Kampala", rand) }`. No model call happens. At ≥ 80%, log `ai_spend_threshold` (business id only).
  3. Build the request:
     - `system`: [prompt text, `cache_control: ephemeral`];
     - `user`: caller content, with document text wrapped by `wrapDocument(text)` → `<document id="{128-bit random nonce}">…</document>`;
     - `output_config: { format: zodOutputFormat(schema), effort }`, effort `low` on Haiku and `medium` on Sonnet (aip §5.2);
     - `max_tokens` from the prompt front matter (4,096 or 16,000);
     - no `tools`, `temperature`, `top_p`, `top_k` or `thinking`, and no prefill;
     - `timeout: 60_000`. The `LLM` request type has no `tools` field at all, so SEC-33 is enforced by the type.
  4. [network call: Claude or Groq] Attempt 1 is `claude-haiku-5-5` via `messages.parse`, or on Groq `openai/gpt-oss-20b` via chat completions with `response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}`, the system prompt first and no `cache_control` (Groq caches automatically). Groq: no `logprobs`/`logit_bias`/`name` (400, V68).
  5. Read `stop_reason` first:
     - `refusal` → record and return `refused` (no retry, ADR-0009);
     - `max_tokens` → record and return `truncated`;
     - otherwise `parsed_output` is checked by `schema.safeParse` (bounds the API strips, V12). If it's valid → record and return `ok`. If it's null or invalid → record `invalid` and go to step 6.
  6. [network call: Claude or Groq] On Groq, attempt 2 is `openai/gpt-oss-120b` with the same request. On Claude, attempt 2 is `claude-sonnet-5-5` via the beta parse path with `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"`. `model_used = response.model`. The same checks apply; a second failure → `invalid` (the caller sends it to review).
  7. [network call: DB] `usage.record(row)` after **each** attempt, including transport errors (tokens 0, `outcome: error`, cost 0), before any return or throw.
  - **Prompt layout check:** a unit test fails if a compiled system prompt contains anything that looks like a date (`\d{4}-\d{2}-\d{2}`) or `{{`. Every tenant then shares one cache entry (ADR-0012).
- **Invariants:**
  - 1: `ai_usage` carries `business_id`, RLS is on, and pgTAP proves deny-all for the 4 roles. `businessId` comes from the job payload that trusted SQL wrote (SEC-26).
  - 2: `ANTHROPIC_API_KEY` joins `SystemEnv`; the lint fixture proves an outside read fails.
  - 3: cost is bigint micro-USD with one half-up rounding per row, and the property tests compare it with a BigInt reference.
  - 4: the clock is injected and `since` comes from `businessDate(now, "Africa/Kampala")`.
  - 8: an attempt row is a billing fact, so duplicates on a job retry are correct. `ai.run` has no other side effect.
  - 10: no tools; output is parsed and then Zod-checked; nothing in the output picks tenant, status or confidence (the caller fills those).
  - 12: logs carry `purpose`, model, outcome, tokens and cost, and never prompt or output text (snapshot test).
  - 13: update and delete are revoked on `ai_usage`.
  - 15: the cap is checked before every call; `CapReached` maps to `Defer`, and B07 re-sends with `read_ct` 0, so it is never dropped.
- **Failure modes:**
  - DB down at the cap check → throw. The job backs off (B07); no model call, no spend.
  - Process dies after the model answers but before `record` → that spend is unlogged (under-count of at most 1 call per worker, the same order as the ADR-0013 §7 overshoot; the Console limit is the backstop).
  - `record` fails → log `ai_usage_write_failed`, return the result anyway. Dropping a paid-for answer is worse, and the monthly Console limit backstops it.
  - SDK 429/5xx/timeout after 2 retries → `AiTransportError` → job backoff → DLQ after 3 (flows §7).
  - Unknown fallback model → priced at the max (D7).
- **Trade-offs:**
  - Chosen: cap check by summing `ai_usage` per call. Rejected: a running-counter row per business-day, updated in the same transaction. That is faster, but it is a second source of truth that can drift from `ai_usage`. At pilot volume (hundreds of calls a day) an indexed sum is cheap.
  - Chosen: prompts compiled to TS. Rejected: reading `.md` at runtime, which breaks in the Vercel bundle.

## Cost

- **Per user action:** B08 adds no AI calls to any user flow.
- **This plan's checks:** unit and DB tests use `FakeLLM` (USD 0). There is one opt-in live smoke test, `pnpm test:ai-live`, per provider, and each runs only with that provider's key set and the user's yes:
  - **Groq (now, free tier, USD 0):** 2 gpt-oss-20b calls with the ~600-token fixture prompt. It proves strict structured output, and shows whether `cached_tokens > 0` on the second call (automatic caching, minimum 128–1024 tokens).
  - **Claude (later, when a key exists):** 2 Haiku calls, to prove structured output and `cache_read_input_tokens > 0` (this verifies V09). Estimate: < 2,000 tokens in, < 1,000 out ≈ USD 0.001.
- **Session cap:** USD 0.05. WhatsApp sends: 0.

## Steps

About 12 steps, so building in a fresh session is recommended.

- [x] 1. Add `@anthropic-ai/sdk` and `groq-sdk` (exact pins) to `packages/ai`, and scaffold the package (`package.json`, `tsconfig`, `src/index.ts`). Read the installed SDKs' types:
  - Anthropic: `messages.parse`, `zodOutputFormat` with Zod 4, the beta parse path with `fallbacks` (Q32), `stop_details` and the usage fields;
  - Groq: `chat.completions.create` with `response_format` json_schema, the `finish_reason` union, `usage.prompt_tokens_details.cached_tokens`, the error classes (Q33);
  - record any new facts (V-rows).
  (check: `pnpm typecheck` 0; a type-only spike file per SDK compiles.)
- [x] 2. `pricing.json` + `cost.ts` (micro-USD, tiers, unknown-model max) (check: unit + property tests against a BigInt reference; the aip §9.2 receipt-line example reproduces).
- [x] 3. Prompt front-matter reader, `pnpm ai:prompts` generator, fixture prompt `prompts/_fixture/v1.md`, stale-file test, no-date/no-placeholder test (check: `pnpm test` green; edit the fixture without regenerating → test FAILS).
- [x] 4. `LLM` port, `FakeLLM`, `AnthropicLLM` (request builder: cache_control, effort, no tools/sampling; `wrapDocument` nonce), `defineOutputSchema()` (D10) (check: request-builder snapshot tests; the type test `@ts-expect-error` on `tools`; a schema with an `.optional()` key is rejected).
- [x] 4b. `GroqLLM` (json_schema strict request, stop mapping D11, usage mapping incl. `cached_tokens`) (check: snapshot of the request body; table test of every `finish_reason`/error → outcome; an unknown signal maps to `invalid`).
- [x] 5. `run()` routing from a per-provider model table (ADR-0016): first model → refusal/truncated/invalid → retry model → outcomes; one usage record per attempt; transport errors (check: the same table-driven tests over `FakeLLM` scripts run for both providers, including "refusal never calls the retry model" and "parsed but out of bounds → retry model").
- [x] 6. Cap check + `CapReached` + 80% log, with an injected clock across the 21:00 UTC boundary (check: unit tests at caps of 0, 79%, 80% and 100% for the business and globally).
- [x] 7. Migration `b08_ai_usage` + pgTAP `050_ai_usage.test.sql` (check: `pnpm db:test` all PASS; new file count +1).
- [x] 8. `apps/api/src/system/ai-usage.ts` (`UsageStore` over the RPCs), `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY` and the caps in `SystemEnv` (key required only for the chosen provider), `.env.example`, provider wiring at boot, and a helper that maps `CapReached` → `Defer` for handlers (check: `pnpm test:api-db` new cases green: record + spentToday round-trip against local Supabase; env tests: missing `AI_PROVIDER` or the chosen key → boot error naming the key).
- [x] 9. ESLint: `@anthropic-ai/sdk` and `groq-sdk` only in `packages/ai`, plus fail and pass fixtures (check: `pnpm lint` 0; both fail fixtures are reported).
- [x] 10. Breaks (below), docs: aip §5.1 and §9 (provider table, Groq prices; cap source = env), dom §15 `AI_USAGE` columns, SEC-05 → in-progress/done, SEC-35 (Groq named as a processor), context-map, ai.md gotchas and the model line; then clear the open conflict in docs/adr/README.md once the user approves the CLAUDE.md edit (check: all commands in Verification green).
- [x] 11. (Needs the user's yes; Groq free tier, USD 0) `AI_PROVIDER=groq pnpm test:ai-live` once (check: 2 `ok` outcomes; record `cached_tokens` on the second call; two rows' cost matches `cost.ts`). Done s24: `pnpm test:ai-live` → `Tests 1 passed (1)`; call 1 `ok` in 1184 / out 193 / cacheRead 0 / 271 µUSD; call 2 `ok` in 160 / out 220 / cacheRead 1024 / 193 µUSD (V71).
- [ ] 12. (Later, only when an Anthropic key exists and the user says yes, USD ≤ 0.05) `AI_PROVIDER=anthropic pnpm test:ai-live` (check: 2 `ok`; second call `cache_read_input_tokens > 0` → V09 verified). This step may stay open when B08 closes; it doesn't block `done`.

## Files

- **Create:**
  - `packages/ai/{package.json,tsconfig.json,pricing.json}`;
  - `packages/ai/src/{index.ts,run.ts,llm.ts,anthropic-llm.ts,groq-llm.ts,fake-llm.ts,providers.ts,output-schema.ts,cost.ts,caps.ts,prompts.ts,prompts.generated.ts,document.ts,errors.ts}`;
  - `packages/ai/prompts/_fixture/v1.md`;
  - `packages/ai/scripts/compile-prompts.ts`;
  - `packages/ai/test/*.test.ts`, `packages/ai/test/live/smoke.live.ts`;
  - `supabase/migrations/20261214190001_b08_ai_usage.sql`, `supabase/tests/database/050_ai_usage.test.sql`;
  - `apps/api/src/system/ai-usage.ts`, `apps/api/test/system/db/ai-usage.test.ts`;
  - `tooling/lint-fixtures/fail/{anthropic-sdk-outside-ai.ts,groq-sdk-outside-ai.ts}`.
- **Change:**
  - `package.json` (scripts `ai:prompts`, `test:ai-live`);
  - `apps/api/package.json` (`@kitabo/ai`);
  - `apps/api/src/system/env.ts`, `.env.example`;
  - `eslint.config.js`, `vitest.config.ts`, `pnpm-lock.yaml`;
  - `docs/architecture/ai-pipeline.md` §9.3, `docs/architecture/domain.md` §15;
  - `docs/security/threat-model.md` (SEC-05), `docs/facts.md`, `docs/context-map.md`;
  - `.claude/rules/ai.md`, `memory.md`, `docs/history/sessions.md`.

## Acceptance criteria

- WHEN a business's spend since 00:00 Kampala reaches its cap, KITABO SHALL make no model call and SHALL raise `CapReached` with `untilMs` at the next Kampala midnight + 0–30 min.
- WHEN Haiku refuses, KITABO SHALL return `refused` without calling Sonnet.
- WHEN Haiku's output is null or fails the Zod check, KITABO SHALL retry exactly once on `claude-sonnet-5-5` with the server-side fallback, and return `invalid` if that fails too.
- WHEN any attempt ends (ok, invalid, refused, truncated or transport error), KITABO SHALL write one `ai_usage` row with its tokens and integer micro-USD cost.
- KITABO SHALL send every system prompt with a `cache_control` breakpoint, and no system prompt SHALL contain tenant data or dates.
- No user role SHALL read or change `ai_usage` rows, and no code outside `packages/ai` SHALL import the Anthropic SDK or `groq-sdk`.
- WHEN `AI_PROVIDER=groq`, KITABO SHALL apply the same caps, outcomes and `ai_usage` rows, with `openai/gpt-oss-20b` first and one retry on `openai/gpt-oss-120b`. WHEN `AI_PROVIDER` or the chosen provider's key is missing, the system paths SHALL fail closed at boot.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0 (counts recorded).
- `pnpm db:start && pnpm db:test` → all files PASS, including `050_ai_usage`.
- `pnpm test:api-db` → all PASS.
- The Vercel bundle builds (`pnpm --filter @kitabo/api build`), which proves the prompts are bundled.
- **Proves an invariant by breaking it** (each FAIL, then restore → PASS):
  1. remove the cap check in `run()` → cap test fails (inv. 15);
  2. `grant select on ai_usage to authenticated` + a permissive policy → pgTAP fails (inv. 1);
  3. import `@anthropic-ai/sdk` in `apps/api` → lint fails (D5);
  4. put `new Date().toISOString()` in the fixture system prompt → prompt-layout test fails (ADR-0012 cache rule).
- No `pnpm evals` (no production prompt exists yet; B17).

## Risks and open questions

- **Q31 (new):** does Haiku 5.5's > 100K price tier count cached input tokens toward the 100K? D7 counts them (over-counts if wrong). Check the pricing docs at step 1.
- **Q32 (new):** are `output_config.format` and the server-side `fallbacks` beta accepted together on Sonnet 5.5, and does the SDK's beta `parse` path carry `fallbacks`? If not, step 6 of the flow drops `fallbacks` and a Sonnet refusal simply goes to review. Verify at step 1 from the SDK types and live docs.
- **V09 (512-token cache minimum) is unverified.** Step 11 verifies it.
- **Zod 4 compatibility of `zodOutputFormat`** is assumed. Step 1 checks it, and I stop if it fails.
- **Q22:** the Console monthly spend limit is the user's backstop; set it before the pilot.
- **Q19** stays open; it doesn't block B08.
- **Q33 (Groq):**
  - the free-tier rate limits are unclear (possibly 100 requests/day on gpt-oss), which could slow B17 evals;
  - the refusal signal is undocumented, so D11 maps unknown signals to `invalid`;
  - training terms aren't stated (no retention by default; turn on Zero Data Retention in Groq's Data Controls before any real document is sent).
- **Groq accuracy is unmeasured until B17, and receipts would rely on a preview vision model** (ADR-0016 consequences).

## Progress

- 2026-12-14 · session 22 · plan written, status `review`. Then the Groq option was added (ADR-0016 accepted; facts V67, V68, Q31–Q33).
- 2026-12-15 · session 23 · built steps 1–10. Two deviations from the plan, both forced by checks:
  - **`messages.create`, not `messages.parse`** (V69): `parse()` throws on a JSON or Zod failure and loses `stop_reason` and `usage`, so an invalid attempt could not be logged or costed. `run()` parses the text itself with the same `zodOutputFormat` schema on the wire.
  - **`ai_usage` has one explicit restrictive `using (false)` policy**, not "no policy" (D1): the B02 guard test requires ≥ 1 policy on every public table. The effect is the same deny-all.
  - SDK pins: `@anthropic-ai/sdk` 1.20.0 (1.21.0 was under pnpm's release-age gate; the auto-added exclude was reverted), `groq-sdk` 1.6.0.
  - Steps 11–12 not run (need the user's yes).
- 2026-12-15 · session 24 · step 11 run on the user's yes (Groq free tier, gpt-oss-20b): 2 `ok`, second call `cached_tokens` 1024, cost assertion vs `cost.ts` passed. The test ran 3 times (the first two runs' output filter hid the counts line), so 6 calls in total. Step 12 stays open (no Anthropic key). Status → `done`. Then: Groq Global ZDR turned on by the user; rerun with ZDR → 2 `ok`, cached 0. B07 + B08 migrations pushed to Frankfurt (4 applied, list local = remote); security advisors: INFO `rls_enabled_no_policy` on 3 `private` tables only (by design, ADR-0015).

## Result

`packages/ai` exists: `run()` with caps before every attempt, one retry on the second model for invalid output, refusals to review, an `ai_usage` row per attempt with an exact integer micro-USD cost, an Anthropic adapter (cached system prompt, effort, server-side fallback on Sonnet) and a Groq adapter behind `AI_PROVIDER`, compiled prompts with a stale/volatility guard, and lint walls that keep both SDKs and both keys inside their homes. `apps/api` boots the runner (fail closed without a provider key) and hands it to job handlers as `ctx.ai`, with `deferOnCap` mapping a cap to B07's `Defer`.

Evidence (2026-12-15): `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm test` 36 files / 502 passed; `pnpm db:test` Files=22, Tests=736 PASS; `pnpm test:api-db` 3 files / 14 passed; `pnpm --filter @kitabo/api build` OK (`_fixture@1` in the bundle). Breaks, each FAIL then PASS: (1) cap check removed → 3 run tests fail; (2) grant + permissive policy on `ai_usage` → pgTAP tests 46–47 fail; (3) `@anthropic-ai/sdk` imported in `apps/api/src/system/ai.ts` → lint error; (4) an ISO date in the fixture prompt → `PromptFileError … contains an ISO date` and the stale test fails. Live (s24): `pnpm test:ai-live` with `AI_PROVIDER=groq` → 1 passed; 2 `ok` outcomes on `openai/gpt-oss-20b`, second call read 1024 cached tokens, both rows' cost equals `cost.ts` (271 and 193 µUSD at list price; free tier, nothing billed). Step 12 (Anthropic, V09) is still open and doesn't block `done`.

## What we learned

- The Anthropic SDK's `parse()` is unusable for a cost log: always `create()` + own parse (V69).
- A deny-all table still needs one restrictive policy to satisfy the RLS guard; write it as `as restrictive … using (false)`.
- A 2^53-sized test row in a shared local DB pushes the global cap over for later tests: integration tests that write cost must clean up before cap assertions.
- groq-sdk builds `APIError.message` from the response body, so tests must use realistic bodies, and `err.name` is just "Error" (use the constructor name).
- Groq caching works on a ~1.2K-token prompt: the second identical-prefix call reported `cached_tokens` 1024 (a 1024-token block), and `GroqLLM` logs `inputTokens` as the uncached remainder (160).
- Vitest hides `console.log` from passing tests unless run with `--reporter=verbose --silent=false`; those flags are now in the `test:ai-live` script.
- Groq Global ZDR (on since s24) appears to disable prompt caching: the rerun showed `cached_tokens` 0 (V71). Privacy wins (inv. 12); the cost model should not count on Groq cache discounts.
- Workspace packages and their third-party deps (the SDKs) are inlined into the Vercel bundle (1.7 MB); no extra `apps/api` dependency was needed.

## Next session

Step 12 (Anthropic live smoke) waits for a key and the user's yes. Next: `Start B12 (fallback line extractor). Load its context-map row; plan first.`

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

steps 1–10 (s23): lint + typecheck 0; `pnpm test` 36 files / 502; `pnpm db:test` 22 files / 736 PASS; `pnpm test:api-db` 14/14; bundle builds; 4 breaks FAIL→PASS; step 11 (s24): `pnpm test:ai-live` Groq 1 passed, 2 `ok`, cached_tokens 1024 (V71); step 12 (Anthropic) open; migration on Frankfurt, advisors INFO only; PR #10 CI green, run 49483767322, merged `0b6ecfa` (s24)
