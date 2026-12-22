// The speech-to-text port (ADR-0002, ADR-0021). A transcript is untrusted text (invariant 10): callers
// pass it to voiceLlm, and never log it (SEC-14).

/** ISO 639-3, as saved in wa_contacts.voice_language. One language per clip (V100). */
export type VoiceLanguage = "lug" | "eng";

export interface SpeechInput {
  bytes: Uint8Array;
  mime: "audio/ogg";
  language: VoiceLanguage;
  /** Length of the clip, read from the file by code; it prices the call and bounds the segments. */
  durationMs: number;
}

export interface SpeechSegment {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface Transcript {
  /** Single-spaced and trimmed. Empty when nothing was heard. */
  text: string;
  /** In time order, inside the clip; null when the provider gave none or any of them makes no sense. */
  segments: SpeechSegment[] | null;
}

export interface SpeechToText {
  readonly provider: string;
  /** Recorded as ai_usage.model_requested. */
  readonly model: string;
  transcribe(input: SpeechInput): Promise<Transcript>;
}

/** A failed call. Carries no response body, URL or text, so it is safe to log. */
export class SpeechToTextError extends Error {
  /** True: the job may back off and try again. False: the same clip would fail again (400, 401, 422). */
  readonly retryable: boolean;
  readonly status: number | null;
  /** "timeout", "network", "bad_response" or "http_<status>". */
  readonly errorClass: string;
  constructor({ provider, status, errorClass, retryable }: { provider: string; status: number | null; errorClass: string; retryable: boolean }) {
    super(`${provider} speech-to-text failed (${errorClass})`);
    this.name = "SpeechToTextError";
    this.status = status;
    this.errorClass = errorClass;
    this.retryable = retryable;
  }
}
