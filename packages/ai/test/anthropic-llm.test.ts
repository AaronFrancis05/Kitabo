import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  anthropicStopKind, buildAnthropicFallbackRequest, buildAnthropicRequest, mapAnthropicResponse, toTransportError,
  type AnthropicMessageLike,
} from "../src/anthropic-llm.ts";
import { documentNonce, wrapDocument } from "../src/document.ts";
import { AiTransportError } from "../src/errors.ts";
import type { LLMRequest } from "../src/llm.ts";
import { defineOutputSchema, OutputSchemaError } from "../src/output-schema.ts";
import { FixtureEcho } from "./fixture-schema.ts";

const REQ: LLMRequest = {
  model: "claude-haiku-5-5", system: "SYSTEM", user: "USER", schema: FixtureEcho, maxTokens: 4096, effort: "low", serverFallback: false,
};

describe("buildAnthropicRequest", () => {
  it("caches the system prompt, sets effort and the schema, and sends nothing else", () => {
    const body = buildAnthropicRequest(REQ);
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
    expect(body).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 4096,
      system: [{ type: "text", text: "SYSTEM", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "USER" }],
      output_config: { effort: "low", format: { type: "json_schema" } },
    });
    // The wire body: no tools, sampling, thinking or prefill (SEC-33, V10).
    const wire = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    for (const k of ["tools", "tool_choice", "temperature", "top_p", "top_k", "thinking"]) expect(wire).not.toHaveProperty(k);
    const schema = (wire.output_config as { format: { schema: Record<string, unknown> } }).format.schema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(["language", "word_count", "contains_amount", "amount_text", "instructions_seen"]);
  });

  it("adds the server-side fallback beta only on the retry request", () => {
    expect(buildAnthropicRequest(REQ)).not.toHaveProperty("fallbacks");
    const retry = buildAnthropicFallbackRequest({ ...REQ, model: "claude-sonnet-5-5", effort: "medium", serverFallback: true });
    expect(retry).toMatchObject({ model: "claude-sonnet-5-5", betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "medium" } });
  });

  it("has no tools field in its request type (SEC-33)", () => {
    // @ts-expect-error tools is not part of LLMRequest
    const bad: LLMRequest = { ...REQ, tools: [] };
    // @ts-expect-error temperature is not part of LLMRequest
    const bad2: LLMRequest = { ...REQ, temperature: 0 };
    expect(bad && bad2).toBeTruthy();
  });
});

const msg = (over: Partial<AnthropicMessageLike> = {}): AnthropicMessageLike => ({
  model: "claude-haiku-5-5",
  stop_reason: "end_turn",
  content: [{ type: "thinking" }, { type: "text", text: '{"a":' }, { type: "text", text: "1}" }],
  usage: { input_tokens: 200, output_tokens: 80, cache_read_input_tokens: 1500, cache_creation_input_tokens: null },
  ...over,
});

describe("mapAnthropicResponse", () => {
  it("joins the text blocks and maps usage, nulls as 0", () => {
    expect(mapAnthropicResponse(msg(), "claude-haiku-5-5")).toEqual({
      stop: "complete", stopReason: "end_turn", text: '{"a":1}', modelUsed: "claude-haiku-5-5",
      billed: [{ model: "claude-haiku-5-5", usage: { inputTokens: 200, outputTokens: 80, cacheReadInputTokens: 1500, cacheCreationInputTokens: 0 } }],
    });
  });

  it.each([
    ["end_turn", "complete"], ["refusal", "refusal"], ["max_tokens", "max_tokens"], ["model_context_window_exceeded", "max_tokens"],
    ["tool_use", "invalid"], ["pause_turn", "invalid"], ["stop_sequence", "invalid"], ["compaction", "invalid"], [null, "invalid"], ["something_new", "invalid"],
  ] as const)("maps stop_reason %s to %s", (reason, kind) => {
    expect(anthropicStopKind(reason)).toBe(kind);
  });

  it("returns no text for any stop but complete", () => {
    expect(mapAnthropicResponse(msg({ stop_reason: "refusal" }), "claude-haiku-5-5").text).toBeNull();
  });

  it("bills each model in usage.iterations when a server-side fallback ran", () => {
    const m = msg({
      model: "claude-sonnet-5",
      usage: {
        input_tokens: 0, output_tokens: 0,
        iterations: [
          { type: "message", model: "claude-sonnet-5-5", input_tokens: 3000, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          { type: "fallback_message", model: "claude-sonnet-5", input_tokens: 3000, output_tokens: 700, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          { type: "compaction", model: null, input_tokens: 9, output_tokens: 9 },
        ],
      },
    });
    const r = mapAnthropicResponse(m, "claude-sonnet-5-5");
    expect(r.modelUsed).toBe("claude-sonnet-5");
    expect(r.billed.map((b) => [b.model, b.usage.outputTokens])).toEqual([["claude-sonnet-5-5", 10], ["claude-sonnet-5", 700]]);
  });
});

describe("toTransportError", () => {
  it("wraps SDK API errors without their message", () => {
    const e = toTransportError(new Anthropic.RateLimitError(429, { secret: "x" }, "rate limited: doc text", new Headers()));
    expect(e).toBeInstanceOf(AiTransportError);
    expect(e).toMatchObject({ provider: "anthropic", status: 429, errorClass: "RateLimitError" });
    expect(String((e as Error).message)).not.toContain("doc text");
    const conn = toTransportError(new Anthropic.APIConnectionTimeoutError());
    expect(conn).toMatchObject({ status: null });
  });

  it("passes other errors through", () => {
    const bug = new TypeError("bug");
    expect(toTransportError(bug)).toBe(bug);
  });
});

describe("defineOutputSchema (D10)", () => {
  it("rejects an .optional() key anywhere, asking for .nullable()", () => {
    expect(() => defineOutputSchema("x@1", z.strictObject({ a: z.string().optional() }))).toThrow(/nullable/);
    expect(() => defineOutputSchema("x@1", z.strictObject({ a: z.strictObject({ b: z.number().optional() }) }))).toThrow(OutputSchemaError);
  });

  it("rejects an object that allows extra keys", () => {
    expect(() => defineOutputSchema("x@1", z.looseObject({ a: z.string() }))).toThrow(/extra keys/);
  });

  it("rejects a recursive schema", () => {
    const Node: z.ZodType = z.lazy(() => z.strictObject({ child: Node.nullable() }));
    expect(() => defineOutputSchema("x@1", z.strictObject({ root: Node }))).toThrow(OutputSchemaError);
  });

  it("rejects a bad id", () => {
    expect(() => defineOutputSchema("Fixture", z.strictObject({ a: z.string() }))).toThrow(/name@version/);
  });

  it("strips bounds from the wire schema but keeps them in the Zod check", () => {
    expect(FixtureEcho.name).toBe("fixture_echo_v1");
    expect(JSON.stringify(FixtureEcho.jsonSchema)).not.toMatch(/maxLength|minimum|maximum|\$schema/);
    expect(FixtureEcho.zod.safeParse({ language: "en", word_count: -1, contains_amount: false, amount_text: null, instructions_seen: false }).success).toBe(false);
  });

  it("keeps a property that happens to be named like a stripped keyword", () => {
    const s = defineOutputSchema("y@1", z.strictObject({ format: z.string(), pattern: z.number() }));
    expect(Object.keys((s.jsonSchema.properties as object))).toEqual(["format", "pattern"]);
  });
});

describe("wrapDocument", () => {
  it("wraps text in a document element with a 128-bit hex id", () => {
    const fixed = () => new Uint8Array(16).fill(0xab);
    expect(wrapDocument("hello", fixed)).toBe(`<document id="${"ab".repeat(16)}">\nhello\n</document>`);
    expect(documentNonce()).toMatch(/^[0-9a-f]{32}$/);
    expect(documentNonce()).not.toBe(documentNonce());
  });
});

describe("PDF documents (B12, V72)", () => {
  it("sends each PDF as a base64 document block before the text, with no citations", () => {
    const body = buildAnthropicRequest({ ...REQ, documents: [{ kind: "pdf", base64: "JVBERi0x" }] });
    expect(body.messages).toEqual([{
      role: "user",
      content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0x" } },
        { type: "text", text: "USER" },
      ],
    }]);
    expect(JSON.stringify(body)).not.toContain("citations");
  });

  it("keeps the plain string user turn when there are no documents", () => {
    expect(buildAnthropicRequest({ ...REQ, documents: [] }).messages).toEqual([{ role: "user", content: "USER" }]);
  });

  it("the fallback request carries the documents too", () => {
    const retry = buildAnthropicFallbackRequest({ ...REQ, serverFallback: true, documents: [{ kind: "pdf", base64: "JVBERi0x" }] });
    expect(JSON.stringify(retry.messages)).toContain('"type":"document"');
  });

  it("the adapter says it can read PDFs and images", async () => {
    const { AnthropicLLM } = await import("../src/anthropic-llm.ts");
    expect(new AnthropicLLM({ apiKey: "test" }).capabilities).toEqual({ pdfInput: true, imageInput: true });
  });
});

describe("images (B20 D4, V94)", () => {
  const JPEG = { kind: "image" as const, mediaType: "image/jpeg" as const, base64: "/9j/4AAQ" };
  const PNG = { kind: "image" as const, mediaType: "image/png" as const, base64: "iVBORw0K" };

  it("sends each image as a base64 image block before the text, keeping its media type", () => {
    const body = buildAnthropicRequest({ ...REQ, images: [JPEG, PNG] });
    expect(body.messages).toEqual([{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "/9j/4AAQ" } },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } },
        { type: "text", text: "USER" },
      ],
    }]);
  });

  it("puts documents first, then images, then the text", () => {
    const body = buildAnthropicRequest({ ...REQ, documents: [{ kind: "pdf", base64: "JVBERi0x" }], images: [JPEG] });
    const content = body.messages[0]!.content as Array<{ type: string }>;
    expect(content.map((b) => b.type)).toEqual(["document", "image", "text"]);
  });

  it("keeps the plain string user turn when there are no images", () => {
    expect(buildAnthropicRequest({ ...REQ, images: [] }).messages).toEqual([{ role: "user", content: "USER" }]);
  });

  it("the fallback request carries the images too, and no tools (SEC-33)", () => {
    const retry = buildAnthropicFallbackRequest({ ...REQ, serverFallback: true, images: [JPEG] });
    expect(JSON.stringify(retry.messages)).toContain('"type":"image"');
    expect(retry).not.toHaveProperty("tools");
  });
});
