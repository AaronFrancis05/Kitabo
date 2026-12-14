---
paths:
  - "packages/ai/**"
  - "evals/**"
---

# AI rules (packages/ai, evals)

Load the `claude-api` skill before changing this code. Spec: ai-pipeline.md. Decisions: ADR-0009 to ADR-0013. Boundary: threat-model TB7.

## Calls
- Every Claude call goes through the `packages/ai` wrapper, which writes its cost to `ai_usage` and enforces the spend caps (SEC-05).
- Order of attempts: deterministic parser → country-pack rules → learned rules → `claude-haiku-5-5` → a retry on `claude-sonnet-5-5` for invalid output → the review queue (ADR-0009). A refusal goes to review.
- Structured output uses `messages.parse` + `zodOutputFormat` (V07), then our own Zod check. If that fails, retry once, then send it to the review queue.

## Trust
- The model gets **no tools**. Document text is data, and model output is never followed as instructions (SEC-33).
- The model never chooses tenant, account, status or confidence. It copies amounts as printed (`amount_text`); code parses them and checks the sums (ai-pipeline §1).
- Confidence comes from code-checked signals (ADR-0010). Model flags can only lower it.
- Send the minimum: no owner name or phone in prompts, and phone numbers in text are tokenised (SEC-35, ADR-0012).

## Prompts and evals
- Prompts live in `packages/ai/prompts/<purpose>/v<N>.md`, with front matter. A released version is never edited; a change is a new file (ADR-0012).
- System prompts hold nothing per-business, so one cache entry serves every tenant.
- Every transaction records `extractor_version` and `prompt_version`.
- A prompt or extractor change must pass `pnpm evals`: ≥ 98% on amounts and dates, ≥ 85% on categories (BUILD_PLAN §5).
- Eval samples are real, anonymised documents and are git-ignored (`evals/samples/**`). Never paste their contents into chat, plans or logs.

## Gotchas
- Haiku 5.5 returns a 400 on non-default `temperature`/`top_p`/`top_k` and on prefill, and has no server-side refusal fallback (V10).
- Sonnet 5.5 returns a 400 on forced `tool_choice` and on `thinking: disabled` (V06, V11).
- Structured outputs need `additionalProperties: false` on every object and can't be recursive. Numeric and string-length limits are stripped, so check them ourselves (V12).
- The SDK retries twice on its own (`maxRetries` 2), and `timeout` is in milliseconds (V13).
- The 512-token cache minimum is unverified (V09).
- Receipt image size: fit Claude's high-resolution tier (ADR-0011), not 1,200 px. Ask for coordinates in absolute pixels of the image as sent (V15).
