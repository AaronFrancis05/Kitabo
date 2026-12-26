// B20 step 7 · The database side of books.extract: reads the source, business, accounts and categories,
// loads the stored rows the planner matches against (B16), and applies the op list through
// `books_write_batch` (one transaction, D6). System client (secret key, invariant 2). Every result is
// Zod-checked; business_id is read from the source row and passed back, never taken from a payload (SEC-26).
// Money is read as text (`::text`) and written as strings: JSON can't carry a bigint exactly (invariant 3, V37).
import type { VoiceLanguage } from "@kitabo/ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DedupeRow, DedupeSourceKind } from "@kitabo/domain";
import { z } from "zod";
import type { AccountProvider } from "./extract.ts";
import type { BookAccount, BookOp, ExistingQuery } from "./plan.ts";
import { SOURCE_KINDS, type SourceKind } from "./route.ts";
import type { RuleRow } from "./rules.ts";
import type { SummaryStore } from "./summary.ts";

export class BooksStoreError extends Error {
  readonly op: string;
  readonly pgCode: string | null;
  readonly constraint: string | null;
  constructor(op: string, pgCode: string | null, constraint: string | null = null) {
    super(`books store ${op} failed${pgCode ? ` (${pgCode}${constraint ? ` ${constraint}` : ""})` : ""}`);
    this.name = "BooksStoreError";
    this.op = op;
    this.pgCode = pgCode;
    this.constraint = constraint;
  }
}

/**
 * Which rule a failed write broke, safe to log (s63), else null. A standard violation gives the
 * constraint's name only. A 23514 raised by our own triggers (B04, B16) is kept whole: those texts
 * interpolate enums, uuids, bp and currency codes, never row values. `details` (the failing row) is
 * never read, and anything outside a strict character set is dropped.
 */
export function constraintOf(message: unknown, pgCode: string | null = null): string | null {
  if (typeof message !== "string") return null;
  const m = /violates (?:check|foreign key|unique|not-null|exclusion) constraint "([a-z0-9_]{1,63})"/.exec(message);
  if (m) return m[1]!;
  if (pgCode === "23514" && /^[a-z][A-Za-z0-9 _,.:()§→-]{0,159}$/.test(message)) return message;
  return null;
}

const Uuid = z.string().uuid();
const SOURCE_STATUSES = ["received", "stored", "duplicate", "needs_password", "extracting", "extracted", "failed", "purged"] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

const SourceRow = z.object({
  id: Uuid,
  business_id: Uuid,
  kind: z.enum(SOURCE_KINDS),
  mime: z.string(),
  status: z.enum(SOURCE_STATUSES),
  storage_path: z.string().nullable(),
  created_at: z.string(),
});
export type SourceRow = z.infer<typeof SourceRow>;

const BusinessRow = z.object({ base_currency: z.string().length(3), timezone: z.string().min(1), country_pack: z.string().regex(/^[a-z]{2}$/) });
export type BusinessRow = z.infer<typeof BusinessRow>;

const AccountRow = z.object({
  id: Uuid,
  kind: z.enum(["mobile_money", "cash", "bank"]),
  provider: z.string().nullable(),
  archived_at: z.string().nullable(),
});

const CategoryRow = z.object({
  id: Uuid, code: z.string(), name_en: z.string(), allowed_kinds: z.array(z.string()), is_custom: z.boolean(), archived_at: z.string().nullable(),
});
export type CategoryRow = z.infer<typeof CategoryRow>;

// The match is validated key by key in rules.ts (toBusinessRules); here only its shape as an object.
const RuleRowSchema = z.object({
  id: Uuid, priority: z.number().int(), match: z.record(z.string(), z.unknown()),
  set_kind: z.string().nullable(), set_category_id: Uuid.nullable(),
});

/** What a finished link waits for (B20 D4; B22 adds the language question). */
const WaitingForSchema = z.enum(["image_model", "voice_model", "voice_language"]);
export type LinkWaitingFor = z.infer<typeof WaitingForSchema>;

const Link = z.object({
  source_id: Uuid, business_id: Uuid, inbound_id: Uuid, wa_user_id: z.string().min(1),
  waiting_for: WaitingForSchema.nullable(), finished_at: z.string().nullable(), summarized_at: z.string().nullable(),
});
export type SourceLink = z.infer<typeof Link>;

const Dir = z.enum(["in", "out"]);
const StoredTxn = z.object({
  id: Uuid,
  account_id: Uuid,
  external_ref: z.string().nullable(),
  direction: Dir,
  ref_leg: z.enum(["main", "fee"]),
  amount: z.string().regex(/^[1-9]\d*$/),
  currency: z.string().length(3),
  occurred_at: z.string(),
  business_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  line_fingerprint: z.string().nullable(),
  kind: z.string(),
  status: z.string(),
  merged_into_id: Uuid.nullable(),
  transfer_group_id: Uuid.nullable(),
  confidence_signals: z.record(z.string(), z.unknown()),
  transaction_sources: z.array(z.object({ sources: z.object({ kind: z.enum(SOURCE_KINDS) }).nullable() })),
});

const WriteResult = z.object({ already: z.boolean(), inserted: z.number().int(), attached: z.number().int() }).passthrough();
export type WriteResult = { already: boolean; inserted: number; attached: number };

/** A source's kind as the matcher sees it (domain.md §7, B16). */
export function dedupeSourceKind(kind: SourceKind): DedupeSourceKind {
  switch (kind) {
    case "momo_statement": case "airtel_statement": case "bank_statement": return "statement";
    case "sms_forward": return "sms";
    case "text_message": return "text";
    case "receipt_image": return "receipt";
    case "voice_note": return "voice";
    case "manual_web": return "manual";
  }
}

const SELECT_TXN =
  "id, account_id, external_ref, direction, ref_leg, amount:amount_minor::text, currency, occurred_at, business_date, " +
  "line_fingerprint, kind, status, merged_into_id, transfer_group_id, confidence_signals, transaction_sources(sources(kind))";

/** A stored row → the planner's DedupeRow. Fields with no column come from `confidence_signals.dedupe` (plan.ts). */
export function toDedupeRow(raw: unknown): DedupeRow {
  const parsed = StoredTxn.safeParse(raw);
  if (!parsed.success) throw new BooksStoreError("load_existing", "shape");
  const t = parsed.data;
  const sig = t.confidence_signals;
  const dd = (typeof sig.dedupe === "object" && sig.dedupe !== null ? sig.dedupe : {}) as Record<string, unknown>;
  const firstKind = t.transaction_sources.find((p) => p.sources !== null)?.sources?.kind ?? "manual_web";
  const counter = dd.counter_account;
  return {
    id: t.id, account_id: t.account_id, external_ref: t.external_ref, direction: t.direction, ref_leg: t.ref_leg,
    amount_minor: BigInt(t.amount), currency: t.currency, occurred_at: new Date(t.occurred_at).toISOString(),
    // Rows written before B20 carry no flag: trusted unless said otherwise (B16 default).
    time_trusted: dd.time_trusted !== false,
    business_date: t.business_date, line_fingerprint: t.line_fingerprint,
    kind: t.kind as DedupeRow["kind"], kind_hint: dd.kind_hint === "transfer" ? "transfer" : null,
    status: t.status as DedupeRow["status"], merged_into_id: t.merged_into_id,
    counterparty_key: null, counterparty_name: null,
    source_kind: dedupeSourceKind(firstKind),
    counter_account: counter === "cash" || counter === "mobile_money" || counter === "bank" ? counter : null,
    implied_leg: sig.implied_leg === true,
    transfer_group_id: t.transfer_group_id,
  };
}

/** A new WhatsApp upload, as `source_create` takes it (B20 step 8). */
export interface NewSource {
  businessId: string;
  inboundId: string;
  waUserId: string;
  kind: SourceKind;
  mime: string;
  bytes: number;
  sha256: string;
  /** The planned object path; ignored when the inbound row already has its source. */
  path: string;
}

const Created = z.object({ source_id: Uuid, duplicate: z.boolean(), duplicate_of: Uuid.nullable() });
export type Created = z.infer<typeof Created>;

/** Q110: what a resent statement's stored lines gave its wallet. The balance itself never leaves the database. */
const ResentStart = z.discriminatedUnion("result", [
  z.object({ result: z.literal("set"), provider: z.string().nullable(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ result: z.literal("unusable") }),
  z.object({ result: z.null() }),
]);
export type ResentStart = z.infer<typeof ResentStart>;

const Claim = z.discriminatedUnion("status", [
  z.object({ status: z.literal("busy") }),
  z.object({ status: z.literal("empty") }),
  z.object({
    status: z.literal("claimed"), claim: Uuid,
    items: z.array(z.object({ source_id: Uuid, wa_user_id: z.string().min(1), waiting_for: WaitingForSchema.nullable() })),
  }),
]);
const StrList = z.array(z.string()).nullable();
const FactRow = z.object({
  id: Uuid, kind: z.enum(SOURCE_KINDS), status: z.enum(SOURCE_STATUSES),
  transaction_sources: z.array(z.object({
    transactions: z.object({
      id: Uuid, status: z.string(), sig: StrList, hard: StrList,
      transaction_sources: z.array(z.object({ source_id: Uuid })),
    }).nullable(),
  })),
});

export interface BooksStore extends SummaryStore {
  /** A `received` source + its link, or a `duplicate` row when the business holds these bytes. Idempotent per inbound row. */
  create(s: NewSource): Promise<Created>;
  source(id: string): Promise<SourceRow | null>;
  /**
   * Q110: a statement already in the books was sent again; its stored lines set the wallet's starting balance if it has
   * none or a later one (domain.md §3). Adds no payment; a rerun answers the same (invariant 8).
   */
  startFromResent(businessId: string, sourceId: string): Promise<ResentStart>;
  business(businessId: string): Promise<BusinessRow>;
  accounts(businessId: string): Promise<BookAccount[]>;
  categories(businessId: string): Promise<CategoryRow[]>;
  /** The business's learned rules (B21), mapped to the categoriser's shape by rules.ts. */
  rules(businessId: string): Promise<RuleRow[]>;
  /** Compare-and-set (flows §10); false when another run moved it first. */
  move(businessId: string, sourceId: string, from: SourceStatus, to: SourceStatus, error: string | null): Promise<boolean>;
  link(sourceId: string): Promise<SourceLink | null>;
  finish(businessId: string, sourceId: string, waitingFor: LinkWaitingFor | null, summarized: boolean): Promise<boolean>;
  /** B22: the contact's saved voice-note language, or null (ADR-0021 D1). */
  voiceLanguage(waUserId: string): Promise<VoiceLanguage | null>;
  /**
   * B22: saves the language and reopens the contact's voice notes still `stored`, in the business they
   * upload to (SEC-26); returns those source ids, oldest first. Safe to repeat (invariant 8).
   */
  voiceLanguageSet(waUserId: string, language: VoiceLanguage): Promise<string[]>;
  /**
   * B22 (s82): pins the language on the note's first read and returns the pinned one, so a retry after the
   * owner changes language still sends what the first attempt sent. First value wins (invariant 8).
   */
  voiceLanguagePin(sourceId: string, language: VoiceLanguage): Promise<VoiceLanguage | null>;
  /** first_upload → active (D10). */
  activate(waUserId: string): Promise<boolean>;
  loadExisting(businessId: string, q: ExistingQuery): Promise<DedupeRow[]>;
  writeBatch(businessId: string, sourceId: string, ops: readonly BookOp[], retention: string): Promise<WriteResult>;
  // ---- the password question (D2). The rows hold ids and a counter only; no call here takes a password.
  /** Asks for a needs_password source's password; returns the source it replaced, if any. */
  passwordAsk(businessId: string, sourceId: string): Promise<{ waUserId: string; replaced: string | null }>;
  passwordGet(waUserId: string): Promise<PendingPassword | null>;
  /** Counts one try before the password is used: the new count (1–3), or null when no try is left. */
  passwordTry(waUserId: string, sourceId: string): Promise<number | null>;
  passwordClear(waUserId: string, sourceId: string): Promise<boolean>;
  /** Drops a text inbound row's body (the password answer), keeping its type. */
  dropInboundBody(inboundId: string): Promise<boolean>;
}

const Pending = z.object({ source_id: Uuid, business_id: Uuid, attempts: z.number().int().min(0).max(3) });
export type PendingPassword = z.infer<typeof Pending>;
const Asked = z.object({ wa_user_id: z.string().min(1), replaced: Uuid.nullable() });

const CHUNK = 100;
const chunks = <T>(xs: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
};

export function createBooksStore(db: SupabaseClient): BooksStore {
  async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new BooksStoreError(fn, error.code ?? null, constraintOf(error.message, error.code ?? null));
    return data;
  }

  return {
    async create(s) {
      const data = await rpc("source_create", {
        p_business: s.businessId, p_inbound_id: s.inboundId, p_wa_user_id: s.waUserId, p_kind: s.kind,
        p_mime: s.mime, p_bytes: s.bytes, p_sha256: s.sha256, p_path: s.path,
      });
      const p = Created.safeParse(data);
      if (!p.success) throw new BooksStoreError("source_create", "shape");
      return p.data;
    },
    async startFromResent(businessId, sourceId) {
      const p = ResentStart.safeParse(await rpc("statement_start_set", { p_business: businessId, p_source: sourceId }));
      if (!p.success) throw new BooksStoreError("statement_start_set", "shape");
      return p.data;
    },
    async source(id) {
      const { data, error } = await db.from("sources").select("id, business_id, kind, mime, status, storage_path, created_at").eq("id", id).maybeSingle();
      if (error) throw new BooksStoreError("source", error.code ?? null);
      if (data === null) return null;
      const p = SourceRow.safeParse(data);
      if (!p.success) throw new BooksStoreError("source", "shape");
      return p.data;
    },
    async business(businessId) {
      const { data, error } = await db.from("businesses").select("base_currency, timezone, country_pack").eq("id", businessId).single();
      if (error) throw new BooksStoreError("business", error.code ?? null);
      const p = BusinessRow.safeParse(data);
      if (!p.success) throw new BooksStoreError("business", "shape");
      return p.data;
    },
    async accounts(businessId) {
      const { data, error } = await db.from("accounts").select("id, kind, provider, archived_at").eq("business_id", businessId);
      if (error) throw new BooksStoreError("accounts", error.code ?? null);
      const p = z.array(AccountRow).safeParse(data);
      if (!p.success) throw new BooksStoreError("accounts", "shape");
      return p.data.map((a) => ({
        id: a.id, kind: a.kind, archived: a.archived_at !== null,
        provider: a.provider === "mtn_momo" || a.provider === "airtel_money" ? (a.provider as AccountProvider) : null,
      }));
    },
    async categories(businessId) {
      const { data, error } = await db.from("categories").select("id, code, name_en, allowed_kinds, is_custom, archived_at").eq("business_id", businessId);
      if (error) throw new BooksStoreError("categories", error.code ?? null);
      const p = z.array(CategoryRow).safeParse(data);
      if (!p.success) throw new BooksStoreError("categories", "shape");
      return p.data;
    },
    async rules(businessId) {
      const { data, error } = await db.from("categorization_rules")
        .select("id, priority, match, set_kind, set_category_id").eq("business_id", businessId);
      if (error) throw new BooksStoreError("categorization_rules", error.code ?? null);
      const p = z.array(RuleRowSchema).safeParse(data);
      if (!p.success) throw new BooksStoreError("categorization_rules", "shape");
      return p.data;
    },
    async move(businessId, sourceId, from, to, err) {
      return (await rpc("source_move", { p_business: businessId, p_source: sourceId, p_from: from, p_to: to, p_error: err })) === true;
    },
    async link(sourceId) {
      const data = await rpc("wa_source_link", { p_source: sourceId });
      if (data === null) return null;
      const p = Link.safeParse(data);
      if (!p.success) throw new BooksStoreError("wa_source_link", "shape");
      return p.data;
    },
    async finish(businessId, sourceId, waitingFor, summarized) {
      return (await rpc("wa_source_finish", { p_business: businessId, p_source: sourceId, p_waiting_for: waitingFor, p_summarized: summarized })) === true;
    },
    async voiceLanguage(waUserId) {
      const data = await rpc("wa_voice_language", { p_wa_user_id: waUserId });
      return data === "lug" || data === "eng" ? data : null;
    },
    async voiceLanguageSet(waUserId, language) {
      const p = z.array(z.uuid()).safeParse(await rpc("wa_voice_language_set", { p_wa_user_id: waUserId, p_language: language }));
      if (!p.success) throw new BooksStoreError("wa_voice_language_set", "shape");
      return p.data;
    },
    async voiceLanguagePin(sourceId, language) {
      const data = await rpc("wa_voice_language_pin", { p_source_id: sourceId, p_language: language });
      return data === "lug" || data === "eng" ? data : null;
    },
    async activate(waUserId) {
      return (await rpc("wa_onboarding_activate", { p_wa_user_id: waUserId })) === true;
    },
    async loadExisting(businessId, q) {
      // Three reads, merged by id: the accounts' ±2-day window, and any row holding one of the keys (ADR-0017).
      const base = () => db.from("transactions").select(SELECT_TXN).eq("business_id", businessId);
      const reads = [];
      if (q.accountIds.length > 0) reads.push(base().in("account_id", q.accountIds).gte("business_date", q.fromDate).lte("business_date", q.toDate));
      for (const c of chunks(q.externalRefs)) reads.push(base().in("external_ref", c));
      for (const c of chunks(q.lineFingerprints)) reads.push(base().in("line_fingerprint", c));
      const byId = new Map<string, DedupeRow>();
      for (const r of reads) {
        const { data, error } = await r;
        if (error) throw new BooksStoreError("load_existing", error.code ?? null);
        for (const raw of data ?? []) {
          const row = toDedupeRow(raw);
          byId.set(row.id, row);
        }
      }
      return [...byId.values()];
    },
    async writeBatch(businessId, sourceId, ops, retention) {
      const data = await rpc("books_write_batch", { p_business: businessId, p_source: sourceId, p_ops: ops, p_retention: retention });
      const p = WriteResult.safeParse(data);
      if (!p.success) throw new BooksStoreError("books_write_batch", "shape");
      return { already: p.data.already, inserted: p.data.inserted, attached: p.data.attached };
    },
    async passwordAsk(businessId, sourceId) {
      const p = Asked.safeParse(await rpc("wa_password_ask", { p_business: businessId, p_source: sourceId }));
      if (!p.success) throw new BooksStoreError("wa_password_ask", "shape");
      return { waUserId: p.data.wa_user_id, replaced: p.data.replaced };
    },
    async passwordGet(waUserId) {
      const data = await rpc("wa_password_get", { p_wa_user_id: waUserId });
      if (data === null) return null;
      const p = Pending.safeParse(data);
      if (!p.success) throw new BooksStoreError("wa_password_get", "shape");
      return p.data;
    },
    async passwordTry(waUserId, sourceId) {
      const data = await rpc("wa_password_try", { p_wa_user_id: waUserId, p_source: sourceId });
      return typeof data === "number" ? data : null;
    },
    async passwordClear(waUserId, sourceId) {
      return (await rpc("wa_password_clear", { p_wa_user_id: waUserId, p_source: sourceId })) === true;
    },
    async dropInboundBody(inboundId) {
      return (await rpc("wa_inbound_drop_body", { p_id: inboundId })) === true;
    },
    async summaryClaim(businessId, quietS) {
      const p = Claim.safeParse(await rpc("wa_summary_claim", { p_business: businessId, p_quiet: `${Math.trunc(quietS)} seconds` }));
      if (!p.success) throw new BooksStoreError("wa_summary_claim", "shape");
      return p.data;
    },
    async summaryFacts(businessId, sourceIds) {
      const out: Awaited<ReturnType<SummaryStore["summaryFacts"]>> = [];
      const batch = new Set(sourceIds);
      for (const c of chunks(sourceIds)) {
        // Signals and hard rules only (string lists), never the excerpt or amounts: the reply gives counts.
        const { data, error } = await db.from("sources")
          .select("id, kind, status, transaction_sources(transactions(id, status, sig:confidence_signals->signals, hard:confidence_signals->hard_rules, transaction_sources(source_id)))")
          .eq("business_id", businessId).in("id", c);
        if (error) throw new BooksStoreError("summary_facts", error.code ?? null);
        const p = z.array(FactRow).safeParse(data);
        if (!p.success) throw new BooksStoreError("summary_facts", "shape");
        for (const s of p.data) {
          out.push({
            sourceId: s.id, kind: s.kind, status: s.status,
            txns: s.transaction_sources.flatMap((ts) => (ts.transactions === null ? [] : [ts.transactions])).map((t) => ({
              id: t.id, status: t.status,
              balanced: (t.sig ?? []).includes("balance_reconciled"),
              unbalanced: (t.hard ?? []).includes("reconciliation_failed"),
              others: t.transaction_sources.some((x) => !batch.has(x.source_id)),
            })),
          });
        }
      }
      return out;
    },
    async summaryDone(claim) {
      const n = await rpc("wa_summary_done", { p_claim: claim });
      return typeof n === "number" ? n : 0;
    },
  };
}
