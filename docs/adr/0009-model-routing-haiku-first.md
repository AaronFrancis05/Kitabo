# ADR-0009: Model routing: Haiku first, one Sonnet retry for invalid output, refusals go to the owner

- **Status:** accepted (Gate A, 2026-12-14). This is proposal **P5** in [ai-pipeline.md](../architecture/ai-pipeline.md) §12.
- **Date:** 2026-12-12
- **Feature(s):** B08 (`packages/ai` wrapper); B12, B13, B14 and B15 call it
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- CLAUDE.md says: use `claude-haiku-5-5` first, then retry on `claude-sonnet-5-5`; check structured output with Zod; if it fails, retry once, then send it to the review queue. It doesn't say what happens on a **refusal**.
- Facts ([facts.md](../facts.md) → Verified facts):
  - Haiku 5.5 costs USD 0.10 / 0.50 per million input / output tokens; Sonnet 5.5 costs USD 2 / 10. **Sonnet is 20× Haiku** on both.
  - A Haiku 5.5 refusal is HTTP 200 with `stop_reason: "refusal"` and a category. Haiku 5.5 has **no** server-side fallback.
  - Sonnet 5.5 has a server-side refusal fallback: beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`.
  - `client.messages.parse()` returns `parsed_output: null` when parsing failed. A refusal or a `max_tokens` stop can return output that doesn't match the schema.
  - The SDK retries 429 and 5xx responses twice by default.
- The A5 cost model ([ai-pipeline.md](../architecture/ai-pipeline.md) §9.2): Sonnet retries are the largest cost item, USD 0.132 of the typical USD 0.23 per shop-month.

## Decision
The policy lives in `ai.run()` (ai-pipeline.md §5.1), the only way code reaches a model.
1. **First attempt:** `claude-haiku-5-5`, structured output via `messages.parse` and `zodOutputFormat`.
2. **Read `stop_reason` before the content:**
   - `refusal` → the source is marked `refused` and goes to the review queue. **It is not resent to Sonnet.** A refused bookkeeping document is most likely a false positive, and the owner can type the figure faster than a retry costs;
   - `max_tokens` → split the chunk in half and try once more on Haiku.
3. **Invalid output** (`parsed_output` is null, or our own Zod check fails on bounds, enums or date shape) → **one retry on `claude-sonnet-5-5`** with the same prompt version. If that fails too → `invalid_output` → review queue.
4. **Every Sonnet call** carries the server-side refusal fallback. `ai_usage.model_used` records the model that actually answered.
5. **A statement that fails reconciliation** re-runs only the first failing page once on Sonnet (ai-pipeline.md §8).
6. **Transport errors** (429, 5xx, timeouts) are not model problems: the SDK retries twice, then the job backs off ([ADR-0003](0003-jobs-pgmq-pg-cron.md)). They never switch model.
7. **One `ai_usage` row per attempt**, failed attempts included, with `model_requested` and `model_used`.

This refines CLAUDE.md's "Haiku first, then a retry on Sonnet": the Sonnet retry is for invalid output, not for refusals. CLAUDE.md's product rules gained that half-sentence at Gate A.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Haiku; Sonnet only for invalid output; refusals to review (chosen)** | Cheapest path that still recovers malformed output; refusals reach the owner at once with a simple question | Some documents a stronger model would have read go to the owner instead |
| B. Also retry Haiku refusals on Sonnet | Recovers more documents automatically | 20× the price per token for the documents most likely to be refused again; B17 can measure the refusal rate before we pay for this |
| C. Sonnet only | Fewer retries, probably better accuracy (not measured) | Receipts alone go from about USD 0.06 to about USD 1.2 per shop-month (20 × the §9.2 Haiku line), over the USD 0.50 budget target |
| D. Haiku only, no retry | Cheapest | Every malformed output becomes an owner question |
| E. Retry invalid output on Haiku again | Cheaper than Sonnet | Untested whether a second Haiku attempt succeeds more often; B17 can compare the two |

## Consequences
- **Good:**
  - Cost is predictable: Sonnet runs only on a measured share of calls.
  - No refusal loop; the owner is asked once, plainly.
- **Bad / accepted risks:**
  - Sonnet retries stay the biggest cost line until prompts lower the retry rate.
  - Refused documents need the owner's input.
- **Revisit if:**
  - B17 shows a Sonnet-retry rate above 15% for any extractor (a prompt problem to fix first);
  - refusals exceed 1% of documents in the pilot (then consider option B);
  - a new model generation changes prices or refusal behaviour.

## Verification
B08 unit tests with a mocked SDK:
- a refusal → `refused`, one `ai_usage` row, no Sonnet call;
- `parsed_output: null` → exactly one Sonnet call → `invalid_output` if that also fails;
- `max_tokens` → the chunk is split and retried once;
- the Sonnet request carries the beta header and `fallbacks: "default"`; Haiku requests carry neither.

B17 reports the refusal rate and the Sonnet-retry rate per extractor.
