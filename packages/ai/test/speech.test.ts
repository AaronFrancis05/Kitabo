// B22 step 4: the Sunbird adapter against a local HTTP server, and the spend cap around it. No outside network.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CapReached } from "../src/errors.ts";
import { SpeechToTextError, type SpeechInput } from "../src/speech/speech-to-text.ts";
import { SunbirdSpeechToText } from "../src/speech/sunbird.ts";
import { speechCostMicroUsd, transcribeWithCaps, type SpeechDeps } from "../src/speech/transcribe.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const KEY = "test-key-not-real";
const AUDIO_URL = "gs://bucket/private-clip.ogg";
const SPOKEN = "nguze sukaali wa mitwalo ena";
const INPUT: SpeechInput = { bytes: new TextEncoder().encode("OggS-fake-audio"), mime: "audio/ogg", language: "lug", durationMs: 5_500 };
const CTX = { businessId: "00000000-0000-4000-8000-000000000001", sourceId: "00000000-0000-4000-8000-0000000000c3", job: { queue: "extract", msgId: 7 }, extractorVersion: "voice_llm@1.0.0" };

let server: Server;
let baseUrl: string;
let handler: (req: IncomingMessage, res: ServerResponse) => void;
let calls: { url: string | undefined; auth: string | undefined; body: string }[] = [];

const reply = (status: number, body: unknown) => {
  handler = (_req, res) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
};
const heard = (over: Record<string, unknown> = {}) => ({
  audio_transcription: SPOKEN, audio_url: AUDIO_URL, segments: [{ start: 0, end: 5.5, text: SPOKEN }], ...over,
});

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      calls.push({ url: req.url, auth: req.headers.authorization, body: Buffer.concat(chunks).toString("latin1") });
      handler(req, res);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  calls = [];
  reply(200, heard());
});

function setup(over: Partial<SpeechDeps> = {}, timeoutMs = 2_000) {
  const usage = new MemoryUsageStore();
  const log = memoryLog();
  const deps: SpeechDeps = {
    stt: new SunbirdSpeechToText({ apiKey: KEY, baseUrl, timeoutMs }), usage, log,
    caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
    now: () => Date.parse("2026-12-18T09:00:00Z"), rand: () => 0.5, microUsdPerMinute: 15_000n, ...over,
  };
  return { deps, usage, log };
}

async function failure(deps: SpeechDeps): Promise<SpeechToTextError> {
  const err: unknown = await transcribeWithCaps(deps, INPUT, CTX).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(SpeechToTextError);
  return err as SpeechToTextError;
}

describe("SunbirdSpeechToText", () => {
  const stt = () => setup().deps.stt;

  it("sends the clip, language and key, and nothing about the owner", async () => {
    await stt().transcribe(INPUT);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "/tasks/audio/transcriptions", auth: `Bearer ${KEY}` });
    const { body } = calls[0]!;
    expect([...body.matchAll(/ name="(\w+)"/g)].map((m) => m[1])).toEqual(["audio", "language", "timestamps"]);
    expect(body).toContain('filename="note.ogg"');
    expect(body).toContain("OggS-fake-audio");
    expect(body).toMatch(/name="language"\r\n\r\nlug\r\n/);
  });

  it("returns the text and segments in ms, and drops audio_url", async () => {
    reply(200, heard({ audio_transcription: ` ${SPOKEN}\n`, segments: [{ start: 0, end: 2.25, text: " nguze sukaali" }, { start: 2.25, end: 9, text: "wa  mitwalo ena" }] }));
    expect(await stt().transcribe(INPUT)).toEqual({
      text: SPOKEN,
      segments: [{ start_ms: 0, end_ms: 2_250, text: "nguze sukaali" }, { start_ms: 2_250, end_ms: 5_500, text: "wa mitwalo ena" }],
    });
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", []],
    ["the wrong shape", [{ from: 0 }]],
    ["backwards", [{ start: 3, end: 1, text: "x" }]],
    ["out of order", [{ start: 3, end: 4, text: "x" }, { start: 1, end: 2, text: "y" }]],
    ["past the end of the clip", [{ start: 6, end: 7, text: "x" }]],
  ])("segments %s → null, and the text is kept", async (_name, segments) => {
    reply(200, heard({ segments }));
    expect(await stt().transcribe(INPUT)).toEqual({ text: SPOKEN, segments: null });
  });

  it("silence is an empty transcript, not an error", async () => {
    reply(200, heard({ audio_transcription: "  ", segments: [] }));
    expect(await stt().transcribe(INPUT)).toEqual({ text: "", segments: null });
  });

  it("never follows a redirect with the clip", async () => {
    handler = (_req, res) => {
      res.writeHead(307, { location: `${baseUrl}/elsewhere` });
      res.end();
    };
    await expect(stt().transcribe(INPUT)).rejects.toMatchObject({ retryable: true });
    expect(calls).toHaveLength(1);
  });
});

describe("failures are typed, charged in full, and carry no content", () => {
  it.each([
    [400, false], [401, false], [403, false], [413, false], [422, false],
    [408, true], [429, true], [500, true], [503, true],
  ])("HTTP %i → retryable %s", async (status, retryable) => {
    reply(status, { detail: SPOKEN, audio_url: AUDIO_URL });
    const { deps, usage, log } = setup();
    const err = await failure(deps);
    expect(err).toMatchObject({ status, retryable, errorClass: `http_${status}` });
    expect(calls).toHaveLength(1); // the job queue retries, not the adapter
    expect(usage.rows).toEqual([expect.objectContaining({ outcome: "error", stopReason: `http_${status}`, modelUsed: null, costMicroUsd: 1_375n })]);
    const visible = JSON.stringify([err.message, err.stack, err.cause, log.lines]);
    for (const secret of [SPOKEN, AUDIO_URL, KEY]) expect(visible).not.toContain(secret);
  });

  it("a timeout is retryable", async () => {
    handler = () => undefined; // never answers
    const { deps, usage } = setup({}, 50);
    expect(await failure(deps)).toMatchObject({ errorClass: "timeout", retryable: true, status: null });
    expect(usage.rows[0]).toMatchObject({ outcome: "error", stopReason: "timeout", costMicroUsd: 1_375n });
  });

  it("a timeout while the body is still arriving is a timeout too", async () => {
    handler = (_req, res) => {
      res.writeHead(200);
      res.write('{"audio_');
    };
    expect(await failure(setup({}, 100).deps)).toMatchObject({ errorClass: "timeout", retryable: true });
  });

  it("a dropped connection is retryable", async () => {
    handler = (req) => req.socket.destroy();
    expect(await failure(setup().deps)).toMatchObject({ errorClass: "network", retryable: true });
  });

  it.each([["not JSON", "<html>"], ["no transcript field", { audio_url: AUDIO_URL }], ["a null transcript", heard({ audio_transcription: null })]])(
    "a 200 with %s is a bad response", async (_name, body) => {
      reply(200, body);
      expect(await failure(setup().deps)).toMatchObject({ errorClass: "bad_response", retryable: true });
    });
});

describe("transcribeWithCaps (invariant 15)", () => {
  it("writes one usage row per call, with no transcript in the logs", async () => {
    const { deps, usage, log } = setup();
    expect((await transcribeWithCaps(deps, INPUT, CTX)).text).toBe(SPOKEN);
    expect(usage.rows).toEqual([expect.objectContaining({
      businessId: CTX.businessId, sourceId: CTX.sourceId, jobQueue: "extract", jobMsgId: 7, purpose: "speech_to_text", attempt: 1,
      promptVersion: "speech_to_text@1", extractorVersion: "voice_llm@1.0.0", outcome: "ok", costMicroUsd: 1_375n,
    })]);
    expect(JSON.stringify(log.lines)).not.toContain("sukaali");
  });

  it.each([
    ["business", { business: 500_000n, global: 500_000n }],
    ["global", { business: 0n, global: 20_000_000n }],
  ])("%s cap reached → 0 calls, 0 rows, wait until 00:00 Kampala", async (scope, spent) => {
    const { deps, usage } = setup();
    usage.spent = spent;
    const err: unknown = await transcribeWithCaps(deps, INPUT, CTX).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CapReached);
    expect((err as CapReached).scope).toBe(scope);
    expect((err as CapReached).untilMs).toBeGreaterThanOrEqual(Date.parse("2026-12-18T21:00:00Z"));
    expect(calls).toHaveLength(0);
    expect(usage.rows).toHaveLength(0);
  });

  it("a failed usage write keeps the transcript", async () => {
    const { deps, usage, log } = setup();
    usage.failRecord = true;
    expect((await transcribeWithCaps(deps, INPUT, CTX)).text).toBe(SPOKEN);
    expect(log.lines.map((l) => l.event)).toContain("ai_usage_write_failed");
  });

  it.each([0, -1, 1.5, Number.NaN])("a clip length of %s throws before any call", async (durationMs) => {
    await expect(transcribeWithCaps(setup().deps, { ...INPUT, durationMs }, CTX)).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
  });
});

describe("speechCostMicroUsd: per second, rounded up once (V102)", () => {
  it.each([
    [60_000, 15_000n, 15_000n],
    [5_500, 15_000n, 1_375n],
    [1, 15_000n, 1n],
    [60_001, 15_000n, 15_001n],
    [120_000, 15_000n, 30_000n],
    [5_500, 0n, 0n],
  ])("%i ms at %s per minute → %s", (ms, rate, cost) => {
    expect(speechCostMicroUsd(ms, rate)).toBe(cost);
  });
});
