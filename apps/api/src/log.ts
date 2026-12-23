// JSON-lines logger with redaction (invariant 12, SEC-14). Every value passes through scrub():
// sensitive keys are dropped, phones masked to 2567XXXXX123, email addresses, tokens and keys replaced.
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
const DROP_KEY = /^(authorization|cookie|set-cookie|token|access_token|refresh_token|id_token|body|text|password|apikey|api_key|secret|.*_secret|.*_key|share.*|.*_token|token_hash|code_hash|wa_me_url)$/i;
// Ugandan numbers: +256 / 256 / 0, then 9 digits starting 3–9, with optional spaces or dashes.
const PHONE = /(?<![\d+])(?:\+?256|0)[\s-]?([3-9])(\d{2})[\s-]?(\d{3})[\s-]?(\d)(\d{2})(?!\d)/g;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const BEARER = /\bBearer\s+[^\s"',;]+/gi;
const SUPABASE_KEY = /\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+/g;
// B23 sign-in (ADR-0022): the wa.me prefilled text carries the code, the link's fragment carries the
// link token, and a code alone looks like `AB12-CD34` (Crockford-style alphabet, upper case).
const WA_ME_TEXT = /(wa\.me\/\d+)\?text=[^\s"'<>]*/gi;
const LINK_FRAGMENT = /#t=[A-Za-z0-9_-]+/g;
const SIGNIN_CODE = /(?<![A-Za-z0-9-])[0-9A-HJKMNP-TV-Z]{4}-?[0-9A-HJKMNP-TV-Z]{4}(?![A-Za-z0-9-])/g;
// B23: an email address, also URL-encoded, in our masked form (a•••@…), or cut off after the @. Wider than
// real addresses on purpose: hiding `root@localhost` costs a log line nothing. The lookbehind starts a
// match only where a run of name characters starts, so a long run stays linear.
const EMAIL = /(?<![\p{L}\p{M}\p{N}._%+'•~-])[\p{L}\p{M}\p{N}._%+'•~-]+(?:@|%40)(?:[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*)?/gu;
const MAX_DEPTH = 6;
const MAX_STRING = 2000;

/** Masks one phone number in any common Ugandan form to `2567XXXXX123` (invariant 12). */
export function maskPhone(text: string): string {
  return text.replace(PHONE, (_m, first: string, _a, _b, d7: string, last2: string) => `256${first}XXXXX${d7}${last2}`);
}

function scrubString(s: string): string {
  const cut = s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}…` : s;
  // Emails first: a phone or code inside an address would otherwise be replaced and leave the rest of it.
  const out = cut.replace(EMAIL, "[email]").replace(JWT, "[jwt]").replace(BEARER, "Bearer [redacted]").replace(SUPABASE_KEY, "[key]")
    .replace(WA_ME_TEXT, "$1?text=[redacted]").replace(LINK_FRAGMENT, "#t=[redacted]").replace(SIGNIN_CODE, signinCode);
  return maskPhone(out);
}

/** A sign-in code needs a digit and a letter, so plain words ("HELPDESK") and numbers stay readable. */
function signinCode(m: string): string {
  return /\d/.test(m) && /[A-Z]/.test(m) ? "[code]" : m;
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
