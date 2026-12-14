// JSON-lines logger with redaction (invariant 12, SEC-14). Every value passes through scrub():
// sensitive keys are dropped, phones masked to 2567XXXXX123, tokens and keys replaced.
// Callers log an allowlist of fields; scrub is the backstop for anything that slips in.

export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  /** A logger that adds `fields` to every line (e.g. request_id). */
  child(fields: LogFields): Logger;
}

export interface LoggerOptions {
  /** Receives one JSON line per event. stdout in the entries, an array in tests. */
  sink: (line: string) => void;
  /** Injected so tests get stable output. */
  now?: () => Date;
}

// Keys whose values never reach a log, whatever they hold.
const DROP_KEY = /^(authorization|cookie|set-cookie|token|access_token|refresh_token|id_token|body|text|password|apikey|api_key|secret|.*_secret|.*_key|share.*)$/i;
// Ugandan numbers: +256 / 256 / 0, then 9 digits starting 3–9, with optional spaces or dashes.
const PHONE = /(?<![\d+])(?:\+?256|0)[\s-]?([3-9])(\d{2})[\s-]?(\d{3})[\s-]?(\d)(\d{2})(?!\d)/g;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const BEARER = /\bBearer\s+[^\s"',;]+/gi;
const SUPABASE_KEY = /\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+/g;
const MAX_DEPTH = 6;
const MAX_STRING = 2000;

/** Masks one phone number in any common Ugandan form to `2567XXXXX123` (invariant 12). */
export function maskPhone(text: string): string {
  return text.replace(PHONE, (_m, first: string, _a, _b, d7: string, last2: string) => `256${first}XXXXX${d7}${last2}`);
}

function scrubString(s: string): string {
  const cut = s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}…` : s;
  return maskPhone(cut.replace(JWT, "[jwt]").replace(BEARER, "Bearer [redacted]").replace(SUPABASE_KEY, "[key]"));
}

/** Returns a redacted deep copy that is safe to log. */
export function scrub(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[depth]";
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value instanceof Error) return { error_class: value.name };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (DROP_KEY.test(k)) continue;
    out[k] = scrub(v, depth + 1);
  }
  return out;
}

export function createLogger({ sink, now = () => new Date() }: LoggerOptions, base: LogFields = {}): Logger {
  const write = (level: LogLevel, event: string, fields: LogFields = {}) => {
    const line = scrub({ ts: now().toISOString(), level, event, ...base, ...fields });
    sink(JSON.stringify(line));
  };
  return {
    info: (e, f) => write("info", e, f),
    warn: (e, f) => write("warn", e, f),
    error: (e, f) => write("error", e, f),
    child: (fields) => createLogger({ sink, now }, { ...base, ...fields }),
  };
}
