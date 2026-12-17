import Groq from "groq-sdk";
import { describe, expect, it } from "vitest";
import { AiTransportError } from "../src/errors.ts";
import { buildGroqRequest, groqErrorToResponse, groqStopKind, mapGroqResponse, type GroqCompletionLike } from "../src/groq-llm.ts";
import type { LLMRequest } from "../src/llm.ts";
import { FixtureEcho } from "./fixture-schema.ts";

const REQ: LLMRequest = {
  model: "openai/gpt-oss-20b", system: "SYSTEM", user: "USER", schema: FixtureEcho, maxTokens: 4096, effort: "low", serverFallback: false,
};

describe("buildGroqRequest", () => {
  it("sends strict json_schema output, system first, and nothing Groq rejects (V67, V68)", () => {
    const body = buildGroqRequest(REQ);
    expect(Object.keys(body).sort()).toEqual(["include_reasoning", "max_completion_tokens", "messages", "model", "reasoning_effort", "response_format"]);
    expect(body).toMatchObject({
      model: "openai/gpt-oss-20b",
      messages: [{ role: "system", content: "SYSTEM" }, { role: "user", content: "USER" }],
      response_format: { type: "json_schema", json_schema: { name: "fixture_echo_v1", strict: true } },
      max_completion_tokens: 4096,
      reasoning_effort: "low",
      include_reasoning: false,
    });
    const wire = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    for (const k of ["tools", "tool_choice", "temperature", "top_p", "logprobs", "logit_bias", "stream"]) expect(wire).not.toHaveProperty(k);
    for (const m of body.messages) expect(m).not.toHaveProperty("name");
    const schema = (body.response_format as { json_schema: { schema: Record<string, unknown> } }).json_schema.schema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(Object.keys(schema.properties as object));
  });
});

const completion = (finish: string | null, content: string | null = '{"a":1}'): GroqCompletionLike => ({
  model: "openai/gpt-oss-20b",
  choices: [{ finish_reason: finish, message: { content } }],
  usage: { prompt_tokens: 1300, completion_tokens: 90, prompt_tokens_details: { cached_tokens: 1024 } },
});

describe("Groq stop mapping (D11)", () => {
  it.each([
    ["stop", "complete"], ["length", "max_tokens"], ["tool_calls", "invalid"], ["function_call", "invalid"],
    [null, "invalid"], [undefined, "invalid"], ["content_filter", "invalid"], ["something_new", "invalid"],
  ] as const)("maps finish_reason %s to %s", (finish, kind) => {
    expect(groqStopKind(finish)).toBe(kind);
  });

  it("maps usage, splitting cached from uncached input", () => {
    expect(mapGroqResponse(completion("stop"), "openai/gpt-oss-20b")).toEqual({
      stop: "complete", stopReason: "stop", text: '{"a":1}', modelUsed: "openai/gpt-oss-20b",
      billed: [{ model: "openai/gpt-oss-20b", usage: { inputTokens: 276, outputTokens: 90, cacheReadInputTokens: 1024, cacheCreationInputTokens: 0 } }],
    });
  });

  it("returns no text unless the stop is complete, and copes with no choices or usage", () => {
    expect(mapGroqResponse(completion("length"), "m").text).toBeNull();
    const empty = mapGroqResponse({ model: "", choices: [], usage: null }, "openai/gpt-oss-20b");
    expect(empty).toMatchObject({ stop: "invalid", stopReason: null, text: null, modelUsed: null });
    expect(empty.billed[0]!.model).toBe("openai/gpt-oss-20b");
  });
});

describe("groqErrorToResponse", () => {
  const h = new Headers();

  it("maps a schema-validation 400 to an invalid attempt (retried on 120b)", () => {
    const byCode = new Groq.BadRequestError(400, { error: { code: "json_validate_failed" } }, "400 bad", h);
    expect(groqErrorToResponse(byCode, "openai/gpt-oss-20b")).toMatchObject({ stop: "invalid", stopReason: "json_validate_failed" });
    const byMessage = new Groq.BadRequestError(400, { error: { message: "Generated JSON does not match the expected schema." } }, undefined, h);
    expect(groqErrorToResponse(byMessage, "openai/gpt-oss-20b").stop).toBe("invalid");
  });

  it("throws AiTransportError for other API errors, without the message", () => {
    for (const err of [
      new Groq.RateLimitError(429, {}, "slow down: doc text", h),
      new Groq.InternalServerError(500, {}, "oops", h),
      new Groq.BadRequestError(400, { error: { code: "invalid_request" } }, "bad param", h),
      new Groq.APIConnectionTimeoutError(),
    ]) {
      let thrown: unknown;
      try { groqErrorToResponse(err, "m"); } catch (e) { thrown = e; }
      expect(thrown).toBeInstanceOf(AiTransportError);
      expect((thrown as Error).message).not.toContain("doc text");
    }
  });

  it("rethrows non-SDK errors unchanged", () => {
    const bug = new TypeError("bug");
    expect(() => groqErrorToResponse(bug, "m")).toThrow(bug);
  });
});

describe("PDF documents (B12, V67)", () => {
  it("says it can't read PDFs, and refuses them without calling the API", async () => {
    const { GroqLLM } = await import("../src/groq-llm.ts");
    let called = 0;
    const client = { chat: { completions: { create: async () => { called++; return {}; } } } };
    const llm = new GroqLLM({ client: client as never });
    expect(llm.capabilities).toEqual({ pdfInput: false, imageInput: false });
    await expect(llm.complete({ ...REQ, documents: [{ kind: "pdf", base64: "JVBERi0x" }] })).rejects.toThrow(/cannot read PDF/);
    expect(called).toBe(0);
  });
});

describe("images (B20 D4)", () => {
  it("says it can't read images, and refuses them without calling the API, like documents", async () => {
    const { GroqLLM } = await import("../src/groq-llm.ts");
    let called = 0;
    const client = { chat: { completions: { create: async () => { called++; return {}; } } } };
    const llm = new GroqLLM({ client: client as never });
    expect(llm.capabilities.imageInput).toBe(false);
    await expect(llm.complete({ ...REQ, images: [{ kind: "image", mediaType: "image/jpeg", base64: "/9j/4AAQ" }] })).rejects.toThrow(/cannot read images/);
    expect(called).toBe(0);
  });
});
