---
paths:
  - "packages/ai/**"
  - "evals/**"
---

# AI rules (packages/ai, evals)

Load the `claude-api` skill before changing this code. Spec: ai-pipeline.md. Decisions: ADR-0009 to ADR-0013. Boundary: threat-model TB7.

## Calls
- Every model call goes through `run()` in `packages/ai` (only it may import `@anthropic-ai/sdk` or `groq-sdk`; lint-enforced), which writes its cost to `ai_usage` and enforces the spend caps (SEC-05).
- Order of attempts: deterministic parser → country-pack rules → learned rules → `claude-haiku-5-5` → a retry on `claude-sonnet-5-5` for invalid output → the review queue (ADR-0009). With `AI_PROVIDER=groq` the same steps use `openai/gpt-oss-20b` → `openai/gpt-oss-120b` (ADR-0016). A refusal goes to review.
- Structured output uses `messages.create` + `output_config.format: zodOutputFormat(...)`, then our own `JSON.parse` + Zod check (`messages.parse` throws and loses usage, V69). If that fails, retry once, then send it to the review queue.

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
- `AI_PROVIDER` (`anthropic|groq`) picks the adapter (ADR-0016); Groq has no refusal signal, so unknown `finish_reason` = invalid (V70).
- Prompts compile into `src/prompts.generated.ts` (`pnpm ai:prompts`); a stale file or a date/`{{` in a system prompt fails the tests.
- PDF input (`LLMRequest.documents`) works only where `llm.capabilities.pdfInput` is true (Anthropic, V72); Groq throws, so check the flag first and skip the call (B12 scans → `unreadable`).
- Image input (`LLMRequest.images`, JPEG/PNG/WebP) works only where `capabilities.imageInput` is true (Anthropic, V94); route with `imageWaitReason` first, and Groq throws (B20).
- PDF text: import `readPdfText` only from `@kitabo/ai/pdf`, never from the package index, so the api bundle stays free of pdfjs (B11).
- Text excerpts are located by code (`ExcerptLocator`, whole words and numbers only); pack-data validators live in the consuming package, because country-packs has no Zod (B13).
- Receipt image size: fit Claude's high-resolution tier (ADR-0011), not 1,200 px. Ask for coordinates in absolute pixels of the image as sent (V15).
- The categoriser checks every model choice against the business's category list in code; the `instructions_seen` flag sends the whole batch to review (B15).
