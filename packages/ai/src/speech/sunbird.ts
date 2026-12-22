// Sunbird adapter (V100, V102): POST /tasks/audio/transcriptions, multipart, Bearer key. The file goes under
// a fixed name with no owner details (SEC-35). The response's audio_url is dropped by the schema: never
// logged, stored or fetched. No retry here: the job queue owns retries.
import { z } from "zod";
import { SpeechToTextError, type SpeechInput, type SpeechSegment, type SpeechToText, type Transcript } from "./speech-to-text.ts";

export const SUNBIRD_BASE_URL = "https://api.sunbird.ai";
/** Plan D9. Real calls took 1.6–3.1 s (V102). */
export const SUNBIRD_TIMEOUT_MS = 20_000;

const ResponseBody = z.object({
  // Required: a 200 without it is a changed API, not a silent clip.
  audio_transcription: z.string(),
  segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).nullish().catch(null),
});

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/** Seconds → ms, cut to the clip. Null when any segment is empty, backwards or out of order. */
function toSegments(raw: z.infer<typeof ResponseBody>["segments"], durationMs: number): SpeechSegment[] | null {
  if (!raw?.length) return null;
  const out: SpeechSegment[] = [];
  let previous = 0;
  for (const s of raw) {
    const start_ms = Math.round(s.start * 1000);
    const end_ms = Math.min(Math.round(s.end * 1000), durationMs);
    if (start_ms < previous || end_ms <= start_ms) return null;
    out.push({ start_ms, end_ms, text: tidy(s.text) });
    previous = start_ms;
  }
  return out;
}

export class SunbirdSpeechToText implements SpeechToText {
  readonly provider = "sunbird";
  readonly model = "sunbird/audio-transcriptions";
  readonly #apiKey: string;
  readonly #url: string;
  readonly #timeoutMs: number;

  /** `baseUrl` and `timeoutMs` are for tests. */
  constructor({ apiKey, baseUrl = SUNBIRD_BASE_URL, timeoutMs = SUNBIRD_TIMEOUT_MS }: { apiKey: string; baseUrl?: string; timeoutMs?: number }) {
    this.#apiKey = apiKey;
    this.#url = `${baseUrl}/tasks/audio/transcriptions`;
    this.#timeoutMs = timeoutMs;
  }

  #error(errorClass: string, retryable: boolean, status: number | null = null): SpeechToTextError {
    return new SpeechToTextError({ provider: this.provider, status, errorClass, retryable });
  }

  async transcribe(input: SpeechInput): Promise<Transcript> {
    const form = new FormData();
    form.set("audio", new Blob([new Uint8Array(input.bytes)], { type: input.mime }), "note.ogg");
    form.set("language", input.language);
    form.set("timestamps", "true");

    let body: string;
    try {
      const res = await fetch(this.#url, {
        method: "POST",
        headers: { authorization: `Bearer ${this.#apiKey}` },
        body: form,
        redirect: "error", // the clip goes to this host only
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw this.#error(`http_${res.status}`, res.status === 408 || res.status === 429 || res.status >= 500, res.status);
      }
      body = await res.text();
    } catch (err) {
      if (err instanceof SpeechToTextError) throw err;
      const timedOut = err instanceof Error && err.name === "TimeoutError";
      throw this.#error(timedOut ? "timeout" : "network", true);
    }

    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw this.#error("bad_response", true, 200);
    }
    const parsed = ResponseBody.safeParse(json);
    if (!parsed.success) throw this.#error("bad_response", true, 200);
    return { text: tidy(parsed.data.audio_transcription), segments: toSegments(parsed.data.segments, input.durationMs) };
  }
}
