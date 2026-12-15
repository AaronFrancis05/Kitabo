# ADR-0016: LLM provider switch: Claude or Groq, one routing policy

- **Status:** accepted 2026-12-14. Amends [ADR-0009](0009-model-routing-haiku-first.md): the model names there become the Anthropic column below. The rest of ADR-0009 (refusal → review, one retry for invalid output only, one `ai_usage` row per attempt) applies to both providers.
- **Date:** 2026-12-14
- **Feature(s):** B08 (the wrapper and both adapters); B12–B15, B17, B22, B25 call it
- **Deciders:** user (session 22: "right now I can't pay for an Anthropic API subscription, so add a Groq API key option"; chose "env switch, same policy" and `groq-sdk`) + Claude session 22

## Context
- **Cost of starting.** The owner can't fund an Anthropic account yet. Groq has a free API tier; it's upgrading to the paid Developer tier that needs a payment method ([V67](../facts.md)).
- **Groq has what the wrapper needs** ([V67](../facts.md), [V68](../facts.md)):
  - strict JSON-schema output (constrained decoding) on `openai/gpt-oss-20b` and `openai/gpt-oss-120b`;
  - automatic prompt caching (50% off cached input, 2-hour expiry);
  - no retention of inference data by default, with Zero Data Retention available;
  - an OpenAI-compatible API, plus its own TypeScript library, `groq-sdk`.
- **Paid prices are near Haiku 5.5:**
  - gpt-oss-20b costs $0.17 / $0.36 per MTok, against Haiku's $0.10 / $0.50 ([V05](../facts.md));
  - gpt-oss-120b costs $0.33 / $0.71, far under Sonnet 5.5 ([V06](../facts.md)).
- **Groq's weak spots** ([Q33](../facts.md)):
  - vision exists only on a **preview** model (`qwen/qwen3.8-27b`);
  - free-tier rate limits are unclear;
  - the refusal signal isn't documented on the pages read.
- **ADR-0002 already plans an `LLM` adapter,** so a second provider is an adapter, not a rewrite.

## Decision
`ai.run()` keeps one routing policy. The provider is picked once, at boot, by env `AI_PROVIDER=anthropic|groq` (Zod-validated; no default; boot fails without it). Each provider's key is a system secret (`ANTHROPIC_API_KEY` or `GROQ_API_KEY`), read only under `apps/api/src/system/**`. Only the chosen key is required.

| Step | `anthropic` | `groq` |
|---|---|---|
| First attempt | `claude-haiku-5-5` | `openai/gpt-oss-20b` |
| Retry on invalid output (once) | `claude-sonnet-5-5` + server-side refusal fallback | `openai/gpt-oss-120b` |
| Images (B14) | Haiku 5.5, high-res tier (ADR-0011) | `qwen/qwen3.8-27b` (preview); B14 re-decides after its evals |
| Structured output | `messages.parse` + `zodOutputFormat` | `response_format` json_schema, `strict: true` |
| Caching | explicit `cache_control` on the system block | automatic; the same system-first layout (ADR-0012) earns it |
| Client | `@anthropic-ai/sdk` | `groq-sdk` |

Rules for both:
- **The same schema rules.** Every property is required, and optional fields become null unions, because Groq's strict mode needs this. Our own Zod bounds always run after parsing.
- **The same caps (ADR-0013)** and the same `ai_usage` row. `model_used` names the provider's model, and `pricing.json` prices both.
- **A refusal or content block goes to review on either provider.** On Groq, a schema failure the API reports as an error counts as invalid output.
- **Each provider must pass the eval gate (B17).** A prompt's front matter lists the models it has passed on. B17 reports scores per provider. The pilot may use only a provider whose prompts have passed.
- **Only `packages/ai` may import either SDK** (lint).

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Env switch, same policy (chosen)** | Free development and evals now; switch to Claude by changing one env var; the policy, caps and audit stay identical | Two adapters to test; prompts may need tuning per provider |
| B. Groq for development only; Claude required in production | Quality risk confined to dev | Needs a paid Anthropic key before the pilot, which the owner can't fund yet |
| C. Groq only for now | Smallest B08 | Rewrites more accepted docs (ADR-0009/0012, aip §5) and loses the Claude path we've verified |
| D. Grok (xAI) | Strong models | No free credits found; its cheapest text model (`grok-4.3`, $1.25 / $2.50 per MTok, https://docs.grok.com/docs/models, checked 2026-12-14) is about 9× Haiku on the aip §9.2 receipt line. The user meant Groq |

## Consequences
- **Good:** B08–B17 can be built and evaluated with no spend. The adapters keep providers swappable (ADR-0002).
- **Bad / accepted risks:**
  - accuracy on Groq is unmeasured until B17;
  - receipts depend on a preview vision model;
  - free-tier rate limits may slow evals;
  - data goes to Groq's US GCP buckets, so SEC-35 and the L4 privacy policy must name Groq;
  - CLAUDE.md's model line and "only caller of Claude" wording need updating (listed in [README](README.md) until fixed).
- **What would make us revisit this:**
  - Groq's eval scores fall below the gate (≥ 98% amounts/dates, ≥ 85% categories);
  - the preview vision model is withdrawn;
  - Groq's data terms (Q33) turn out to allow training on our data.

## Verification
- B08 unit tests run the same routing table for both adapters against fakes.
- A boot test fails with no `AI_PROVIDER`, or without the chosen provider's key.
- A lint fixture fails on importing `groq-sdk` outside `packages/ai`.
- An opt-in live smoke test per provider: Groq first (free), Claude when a key exists.
- B17 reports eval scores per provider.
