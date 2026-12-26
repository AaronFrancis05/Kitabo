// The only place the Supabase secret key and the drain secret are read (invariant 2, SEC-24, SEC-36, V60).
import { z } from "zod";
import { EnvError } from "../env.ts";
import { isBsuid, toE164 } from "./whatsapp/identity.ts";

const SystemEnv = z.object({
  SUPABASE_SECRET_KEY: z.string().regex(/^sb_secret_[A-Za-z0-9_-]+$/),
  // Shared with Vault's kitabo_drain_secret; signs pg_cron's drain requests (D12).
  INTERNAL_DRAIN_SECRET: z.string().min(32),
});
export type SystemEnv = z.infer<typeof SystemEnv>;

// B08 D3: the model provider, its key, and the daily caps in micro-USD (ADR-0013, ADR-0016).
// Only the chosen provider's key is required. Keys are read here only (invariant 2's rule).
const MICRO_USD = z.string().regex(/^[0-9]{1,15}$/).transform((s) => BigInt(s));
const API_KEY = z.string().min(20).max(500).regex(/^\S+$/);
const AiEnv = z
  .object({
    AI_PROVIDER: z.enum(["anthropic", "groq"]),
    ANTHROPIC_API_KEY: API_KEY.optional(),
    GROQ_API_KEY: API_KEY.optional(),
    AI_CAP_BUSINESS_DAILY_MICRO_USD: MICRO_USD.default(500_000n), // USD 0.50 (aip §9.3)
    AI_CAP_GLOBAL_DAILY_MICRO_USD: MICRO_USD.default(20_000_000n), // USD 20 (pilot)
  })
  .superRefine((env, ctx) => {
    const key = env.AI_PROVIDER === "anthropic" ? "ANTHROPIC_API_KEY" : "GROQ_API_KEY";
    if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: "required for the chosen AI_PROVIDER" });
  });
export type AiEnv = z.infer<typeof AiEnv>;

/** Validates the AI settings. Throws EnvError naming the bad keys, never their values (SEC-47). */
export function loadAiEnv(source: Readonly<Record<string, string | undefined>>): AiEnv {
  const empty = (v: string | undefined) => (v === "" ? undefined : v);
  const result = AiEnv.safeParse({
    AI_PROVIDER: empty(source.AI_PROVIDER),
    ANTHROPIC_API_KEY: empty(source.ANTHROPIC_API_KEY),
    GROQ_API_KEY: empty(source.GROQ_API_KEY),
    AI_CAP_BUSINESS_DAILY_MICRO_USD: empty(source.AI_CAP_BUSINESS_DAILY_MICRO_USD),
    AI_CAP_GLOBAL_DAILY_MICRO_USD: empty(source.AI_CAP_GLOBAL_DAILY_MICRO_USD),
  });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new EnvError(keys);
  }
  return result.data;
}

/** Validates the system secrets. Throws EnvError naming the bad keys, never their values (SEC-47). */
export function loadSystemEnv(source: Readonly<Record<string, string | undefined>>): SystemEnv {
  const result = SystemEnv.safeParse({
    SUPABASE_SECRET_KEY: source.SUPABASE_SECRET_KEY,
    INTERNAL_DRAIN_SECRET: source.INTERNAL_DRAIN_SECRET,
  });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new EnvError(keys);
  }
  return result.data;
}

// B18: WhatsApp Cloud API settings and the phone-hash pepper (ADR-0018, V79, V83). Read here only
// (invariant 2's rule). Missing keys make /webhooks/whatsapp fail closed (SEC-47).
const WhatsAppEnv = z.object({
  WHATSAPP_APP_SECRET: z.string().min(16).max(256).regex(/^\S+$/),
  WHATSAPP_VERIFY_TOKEN: z.string().min(16).max(256).regex(/^\S+$/),
  WHATSAPP_ACCESS_TOKEN: z.string().min(20).max(1000).regex(/^\S+$/),
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^[0-9]{1,32}$/),
  WHATSAPP_GRAPH_VERSION: z.string().regex(/^v[0-9]{1,3}\.[0-9]$/).default("v27.0"),
  PHONE_HASH_PEPPER: z.string().min(32).max(256),
  ADMIN_WA_USER_ID: z.string().regex(/^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/).optional(),
  // B19 D1: dev-only `BSUID=E.164` pairs, comma-separated (parsed below; never logged or stored).
  WA_DEV_RECIPIENTS: z.string().max(2000).optional(),
});
type WhatsAppEnvRaw = z.infer<typeof WhatsAppEnv>;
export type WhatsAppEnv = Omit<WhatsAppEnvRaw, "WA_DEV_RECIPIENTS"> & {
  /** BSUID → E.164 for the dev-only 131030 fallback (D1); empty unless set outside production. */
  WA_DEV_RECIPIENTS: ReadonlyMap<string, string>;
};

/** At most this many dev recipients: our own cap, to keep the fallback a test-phone tool. */
const DEV_RECIPIENTS_MAX = 5;
/** Where the dev fallback may be set at all (D1). `KITABO_ENV` is validated by loadEnv. */
const DEV_FALLBACK_ENVS = new Set(["development", "test", "preview"]);

/** Parses `BSUID=E.164,…`, or null when any pair is bad, repeated or over the limit. */
function parseDevRecipients(raw: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const pair of raw.split(",").map((p) => p.trim()).filter((p) => p !== "")) {
    const eq = pair.indexOf("=");
    if (eq < 1) return null;
    const bsuid = pair.slice(0, eq).trim();
    const e164 = toE164(pair.slice(eq + 1).trim());
    if (!isBsuid(bsuid) || e164 === null || out.has(bsuid)) return null;
    out.set(bsuid, e164);
  }
  return out.size >= 1 && out.size <= DEV_RECIPIENTS_MAX ? out : null;
}

// B20 D9, SEC-08, Q42: the hosts a WhatsApp media URL may point at. Meta documents none (V93), so
// there is no default: a deployment without it can't download media, and says so at load time.
// Kept out of WhatsAppEnv so the webhook and replies keep working while it is unset.
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MEDIA_HOSTS_MAX = 10;
export interface MediaEnv {
  WA_MEDIA_HOSTS: readonly string[];
}

/** Validates WA_MEDIA_HOSTS (comma-separated exact host names). Throws EnvError naming the key. */
export function loadMediaEnv(source: Readonly<Record<string, string | undefined>>): MediaEnv {
  const hosts = (source.WA_MEDIA_HOSTS ?? "").split(",").map((h) => h.trim()).filter((h) => h !== "");
  const ok =
    hosts.length >= 1 &&
    hosts.length <= MEDIA_HOSTS_MAX &&
    hosts.every((h) => HOST.test(h)) &&
    new Set(hosts).size === hosts.length;
  if (!ok) throw new EnvError(["WA_MEDIA_HOSTS"]);
  return { WA_MEDIA_HOSTS: hosts };
}

// B23, ADR-0023: the bot's own number, digits only (E.164 without "+"), for the Connect `wa.me` link the
// browser shows. Kept out of WhatsAppEnv so the webhook keeps working while it is unset; the
// Connect routes fail closed without it.
export interface BotEnv {
  WA_BOT_NUMBER: string;
}

/** Validates WA_BOT_NUMBER. Throws EnvError naming the key, never its value (SEC-47). */
export function loadBotEnv(source: Readonly<Record<string, string | undefined>>): BotEnv {
  const raw = (source.WA_BOT_NUMBER ?? "").trim();
  if (!/^[1-9][0-9]{7,14}$/.test(raw)) throw new EnvError(["WA_BOT_NUMBER"]);
  return { WA_BOT_NUMBER: raw };
}

// B22 D7, D8: Sunbird speech-to-text. The key is the switch, so neither set = voice notes wait. One
// without the other is an error: a key with no price would hide the spend from the caps (invariant 15).
const SpeechEnv = z.object({
  SUNBIRD_API_KEY: API_KEY,
  /** Above zero; Sunbird publishes no price, so there is no default (V102, Q47). */
  SUNBIRD_MICRO_USD_PER_MINUTE: z.string().regex(/^[1-9][0-9]{0,8}$/).transform((s) => BigInt(s)),
});
export type SpeechEnv = z.infer<typeof SpeechEnv>;

/** The speech settings, or undefined when voice is off. Throws EnvError naming the bad keys, never their values (SEC-47). */
export function loadSpeechEnv(source: Readonly<Record<string, string | undefined>>): SpeechEnv | undefined {
  const value = (k: keyof SpeechEnv) => source[k]?.trim() || undefined;
  const raw = { SUNBIRD_API_KEY: value("SUNBIRD_API_KEY"), SUNBIRD_MICRO_USD_PER_MINUTE: value("SUNBIRD_MICRO_USD_PER_MINUTE") };
  if (raw.SUNBIRD_API_KEY === undefined && raw.SUNBIRD_MICRO_USD_PER_MINUTE === undefined) return undefined;
  const result = SpeechEnv.safeParse(raw);
  if (!result.success) throw new EnvError([...new Set(result.error.issues.map((i) => String(i.path[0])))]);
  return result.data;
}

/**
 * B25, ADR-0051 §5: the AI comment on monthly reports. Off unless REPORT_COMMENT_ENABLED is exactly "true", and
 * then AI_PROVIDER must be anthropic (it runs on Claude's batches). Throws EnvError naming the key (SEC-47).
 */
export function loadReportCommentEnv(source: Readonly<Record<string, string | undefined>>): boolean {
  const raw = (source.REPORT_COMMENT_ENABLED ?? "").trim();
  if (raw === "" || raw === "false") return false;
  if (raw !== "true" || source.AI_PROVIDER !== "anthropic") throw new EnvError(["REPORT_COMMENT_ENABLED"]);
  return true;
}

// B24 step 8: what the wa:template command needs. The API itself never reads the business account id.
const TemplateAdminEnv = WhatsAppEnv.pick({ WHATSAPP_ACCESS_TOKEN: true, WHATSAPP_GRAPH_VERSION: true }).extend({
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().regex(/^[0-9]{1,32}$/),
});
export type TemplateAdminEnv = z.infer<typeof TemplateAdminEnv>;

/** Validates the wa:template settings. Throws EnvError naming the bad keys, never their values (SEC-47). */
export function loadTemplateAdminEnv(source: Readonly<Record<string, string | undefined>>): TemplateAdminEnv {
  const keys = Object.keys(TemplateAdminEnv.shape) as (keyof TemplateAdminEnv)[];
  const result = TemplateAdminEnv.safeParse(Object.fromEntries(keys.map((k) => [k, source[k]?.trim() || undefined])));
  if (!result.success) throw new EnvError([...new Set(result.error.issues.map((i) => String(i.path[0])))]);
  return result.data;
}

/** Validates the WhatsApp settings. Throws EnvError naming the bad keys, never their values (SEC-47). */
export function loadWhatsAppEnv(source: Readonly<Record<string, string | undefined>>): WhatsAppEnv {
  const empty = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : v);
  const keys = Object.keys(WhatsAppEnv.shape) as (keyof typeof WhatsAppEnv.shape)[];
  const result = WhatsAppEnv.safeParse(Object.fromEntries(keys.map((k) => [k, empty(source[k])])));
  const bad = new Set(result.success ? [] : result.error.issues.map((i) => String(i.path[0])));
  let devRecipients: ReadonlyMap<string, string> = new Map();
  const rawDev = empty(source.WA_DEV_RECIPIENTS);
  if (rawDev !== undefined) {
    // Defence in depth for D1: loadEnv refuses production too, but this is where the map is made.
    const parsed = DEV_FALLBACK_ENVS.has(source.KITABO_ENV ?? "") ? parseDevRecipients(rawDev) : null;
    if (parsed === null) bad.add("WA_DEV_RECIPIENTS");
    else devRecipients = parsed;
  }
  if (!result.success || bad.size > 0) throw new EnvError([...bad]);
  return { ...result.data, WA_DEV_RECIPIENTS: devRecipients };
}
