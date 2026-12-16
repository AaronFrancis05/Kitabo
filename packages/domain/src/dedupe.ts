// De-duplication and transfer linking (domain.md §4, §7; ADR-0017; plans/B16-dedup-linking.md).
// Pure: it decides, the database writes. The unique key is the backstop; this planner is the judge,
// and anything it isn't sure of becomes a question for the owner, never a silent merge (invariant 7).
// The writer (B20) runs the actions in one DB transaction through merge_transaction / link_transfer.
import type { Direction, Kind } from "./ledger.ts";

export type RefLeg = "main" | "fee";
export type AccountKind = "mobile_money" | "cash" | "bank";
export type TxnStatus = "needs_review" | "confirmed" | "rejected" | "merged";
/** Where a row's numbers came from. `statement` and `sms` carry a provider ID or balance. */
export type DedupeSourceKind = "statement" | "sms" | "receipt" | "voice" | "text" | "manual";

export interface DedupeRow {
  /** The DB id of a stored row, or a batch ref for a new one. */
  id: string;
  /** null = unknown (a receipt often doesn't say which wallet paid). */
  account_id: string | null;
  external_ref: string | null;
  direction: Direction;
  ref_leg: RefLeg;
  /** > 0, minor units (invariant 3). */
  amount_minor: bigint;
  currency: string;
  /** ISO 8601 instant. */
  occurred_at: string;
  /** false when the source's clock can't be trusted (AirtelCard, Q37). */
  time_trusted: boolean;
  /** YYYY-MM-DD in the business's zone (invariant 4). */
  business_date: string;
  line_fingerprint: string | null;
  kind: Kind | null;
  kind_hint: "transfer" | null;
  status: TxnStatus;
  merged_into_id: string | null;
  counterparty_key: string | null;
  counterparty_name: string | null;
  source_kind: DedupeSourceKind;
  /** The categoriser's guess at the other side of a transfer (B15 `counter_account`). */
  counter_account: AccountKind | null;
  /** A leg the system created because the other side was never recorded (domain.md §4). */
  implied_leg: boolean;
  transfer_group_id: string | null;
}

export interface OwnAccount {
  id: string;
  kind: AccountKind;
  provider: "mtn_momo" | "airtel_money" | null;
}

// ---------------------------------------------------------------- keys

/** The provider-ID key of ADR-0017, or null when the row has no ID or no known account. */
export function refKey(row: Pick<DedupeRow, "account_id" | "external_ref" | "direction" | "ref_leg">): string | null {
  if (row.external_ref === null || row.account_id === null) return null;
  return [row.account_id, row.external_ref, row.direction, row.ref_leg].join("\u001f");
}

/**
 * The canonical text hashed (sha256, by the writer) into `line_fingerprint` for a statement line with
 * no provider ID (domain.md §7). The instant is normalised to UTC milliseconds, so two spellings of
 * one time give one fingerprint.
 */
export function fingerprintInput(
  occurredAt: string, amountMinor: bigint, direction: Direction, balanceAfterMinor: bigint | null,
): string {
  const ms = Date.parse(occurredAt);
  if (Number.isNaN(ms)) throw new RangeError(`fingerprintInput: not an instant: ${occurredAt}`);
  if (amountMinor <= 0n) throw new RangeError("fingerprintInput: amount must be > 0");
  return ["v1", new Date(ms).toISOString(), amountMinor.toString(), direction, balanceAfterMinor?.toString() ?? ""].join("|");
}

// ---------------------------------------------------------------- exact match

export type ExactMatch =
  | { type: "insert" }
  | { type: "attach_to"; id: string }
  /** Same key, different amount or currency: never merged (ADR-0017). */
  | { type: "review_ref_conflict"; id: string };

const isLive = (r: DedupeRow): boolean => r.status === "needs_review" || r.status === "confirmed";

/** Follow merged rows to the row that now holds their proof. */
function resolve(id: string, byId: ReadonlyMap<string, DedupeRow>): string {
  let cur = byId.get(id);
  for (let hops = 0; cur && cur.status === "merged" && cur.merged_into_id !== null && hops < 16; hops++) {
    const next = byId.get(cur.merged_into_id);
    if (!next) return cur.merged_into_id;
    cur = next;
  }
  return cur?.id ?? id;
}

export function exactMatch(row: DedupeRow, existing: readonly DedupeRow[]): ExactMatch {
  const byId = new Map(existing.map((e) => [e.id, e]));
  const key = refKey(row);
  if (key !== null) {
    // Every stored row holds its key, merged and rejected ones too, so all of them are compared.
    const hit = existing.find((e) => refKey(e) === key);
    if (hit) {
      if (hit.amount_minor !== row.amount_minor || hit.currency !== row.currency) {
        return { type: "review_ref_conflict", id: hit.id };
      }
      return { type: "attach_to", id: resolve(hit.id, byId) };
    }
    return { type: "insert" };
  }
  if (row.line_fingerprint !== null && row.account_id !== null) {
    const hit = existing.find((e) => e.account_id === row.account_id && e.line_fingerprint === row.line_fingerprint);
    // The fingerprint already covers amount, direction and balance.
    if (hit) return { type: "attach_to", id: resolve(hit.id, byId) };
  }
  return { type: "insert" };
}

// ---------------------------------------------------------------- receipt ↔ statement (domain.md §7)

const NAME_STOPWORDS = new Set(["ltd", "limited", "co", "company", "enterprises", "enterprise"]);
export const NAME_SIMILARITY_MIN = 0.6;
export const RECEIPT_MAX_DAYS = 2;

function nameTokens(name: string): Set<string> {
  const words = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ");
  return new Set(words.filter((w) => w.length > 1 && !NAME_STOPWORDS.has(w)));
}

/** Shared tokens ÷ tokens of the longer name, after normalising (plan decision 5). 0 when either is empty. */
export function nameSimilarity(a: string | null, b: string | null): number {
  if (a === null || b === null) return 0;
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  const longer = Math.max(ta.size, tb.size);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / longer;
}

function dayNumber(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`not a business date: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}
const dayGap = (a: string, b: string): number => Math.abs(dayNumber(a) - dayNumber(b));

const RECEIPT_LIKE: ReadonlySet<DedupeSourceKind> = new Set(["receipt", "voice"]);
const PROVIDER_LIKE: ReadonlySet<DedupeSourceKind> = new Set(["statement", "sms"]);

function sameEvent(receipt: DedupeRow, provider: DedupeRow): boolean {
  if (receipt.amount_minor !== provider.amount_minor || receipt.currency !== provider.currency) return false;
  if (receipt.direction !== provider.direction) return false;
  if (receipt.account_id !== null && receipt.account_id !== provider.account_id) return false;
  if (dayGap(receipt.business_date, provider.business_date) > RECEIPT_MAX_DAYS) return false;
  const sameHash = receipt.counterparty_key !== null && receipt.counterparty_key === provider.counterparty_key;
  return sameHash || nameSimilarity(receipt.counterparty_name, provider.counterparty_name) >= NAME_SIMILARITY_MIN;
}

export type ReceiptMatch =
  | { type: "none" }
  /** The receipt row merges into this statement/SMS row, which gains `receipt_matched`. */
  | { type: "merge_into"; id: string }
  /** A statement/SMS row absorbs this stored receipt row (the receipt came first). */
  | { type: "absorb"; id: string }
  /** Several candidates: ask the owner ("Which payment is this receipt for?"). */
  | { type: "ask"; ids: string[] };

export function receiptMatch(row: DedupeRow, existing: readonly DedupeRow[]): ReceiptMatch {
  const live = existing.filter((e) => isLive(e) && !e.implied_leg && e.id !== row.id);
  let ids: string[];
  let one: "merge_into" | "absorb";
  if (RECEIPT_LIKE.has(row.source_kind)) {
    ids = live.filter((e) => PROVIDER_LIKE.has(e.source_kind) && sameEvent(row, e)).map((e) => e.id);
    one = "merge_into";
  } else if (PROVIDER_LIKE.has(row.source_kind)) {
    ids = live.filter((e) => RECEIPT_LIKE.has(e.source_kind) && sameEvent(e, row)).map((e) => e.id);
    one = "absorb";
  } else {
    return { type: "none" };
  }
  if (ids.length === 0) return { type: "none" };
  if (ids.length === 1) return { type: one, id: ids[0]! };
  return { type: "ask", ids };
}

// ---------------------------------------------------------------- transfers (domain.md §4, V76)

export const TRANSFER_MAX_GAP_MS = 15 * 60 * 1000;

const transferish = (r: DedupeRow): boolean => r.kind === "transfer" || r.kind_hint === "transfer";

function closeInTime(a: DedupeRow, b: DedupeRow): boolean {
  if (a.time_trusted && b.time_trusted) {
    return Math.abs(Date.parse(a.occurred_at) - Date.parse(b.occurred_at)) <= TRANSFER_MAX_GAP_MS;
  }
  return dayGap(a.business_date, b.business_date) <= 1;
}

export type TransferMatch =
  | { type: "none" }
  /** Link this row and `id` as one transfer pair (link_transfer). */
  | { type: "link"; id: string }
  /** This real row replaces implied leg `id` (merge_transaction implied → real). */
  | { type: "replace_implied"; id: string }
  | { type: "ask"; ids: string[] }
  /** No partner: create the other leg on `account_id`, marked implied. */
  | { type: "implied_leg"; account_id: string }
  /** A transfer with no partner and no single counter account: the owner says where it went. */
  | { type: "review" };

export function transferMatch(row: DedupeRow, existing: readonly DedupeRow[], ownAccounts: readonly OwnAccount[]): TransferMatch {
  if (row.account_id === null || !isLive(row)) return { type: "none" };
  const owned = new Set(ownAccounts.map((a) => a.id));
  if (!owned.has(row.account_id)) return { type: "none" };
  const sameMoney = (e: DedupeRow): boolean => e.amount_minor === row.amount_minor && e.currency === row.currency;

  const candidates = existing.filter((e) => isLive(e) && e.id !== row.id && sameMoney(e) && closeInTime(row, e));
  const links = candidates.filter((e) =>
    !e.implied_leg && e.transfer_group_id === null
    && e.account_id !== null && owned.has(e.account_id) && e.account_id !== row.account_id
    && e.direction !== row.direction
    && (transferish(row) || transferish(e)));
  const implied = candidates.filter((e) =>
    e.implied_leg && e.transfer_group_id !== null && e.account_id === row.account_id && e.direction === row.direction);

  const all = [...links, ...implied];
  if (all.length > 1) return { type: "ask", ids: all.map((e) => e.id) };
  if (links.length === 1) return { type: "link", id: links[0]!.id };
  if (implied.length === 1) return { type: "replace_implied", id: implied[0]!.id };

  if (!transferish(row)) return { type: "none" };
  if (row.counter_account === null) return { type: "review" };
  const others = ownAccounts.filter((a) => a.kind === row.counter_account && a.id !== row.account_id);
  return others.length === 1 ? { type: "implied_leg", account_id: others[0]!.id } : { type: "review" };
}

// ---------------------------------------------------------------- the batch plan

export type DedupeHardRule = "ref_conflict" | "multiple_duplicates";

export type PlanAction =
  /** No new row: attach this row's proof to `to` (and add `receipt_matched` when set). */
  | { row: string; op: "attach"; to: string; receipt_matched: boolean }
  | {
      row: string;
      op: "insert";
      /** Forces needs_review (aip §7.3). */
      hard_rules: DedupeHardRule[];
      /**
       * ref_conflict only: store the row with external_ref = null, because the unique key holds the
       * other row; keep the provider ID and `conflict_with` in confidence_signals for the owner.
       */
      conflict_with: string | null;
      /** The rows the owner chooses between when `multiple_duplicates` is set. */
      ask: string[];
      /** A stored receipt row to merge into this one after the insert (merge_transaction). */
      absorb: string | null;
      transfer: TransferMatch;
    };

/**
 * Plans one source's rows in order. Rows accepted earlier in the batch count as existing, so a
 * statement listing T12 and T13 gives two rows and an SMS forwarded twice gives one (decision 8).
 */
export function planBatch(rows: readonly DedupeRow[], existing: readonly DedupeRow[], ownAccounts: readonly OwnAccount[]): PlanAction[] {
  const pool: DedupeRow[] = [...existing];
  const actions: PlanAction[] = [];
  const update = (id: string, patch: Partial<DedupeRow>): void => {
    const i = pool.findIndex((p) => p.id === id);
    if (i >= 0) pool[i] = { ...pool[i]!, ...patch };
  };

  for (const row of rows) {
    const exact = exactMatch(row, pool);
    if (exact.type === "attach_to") {
      actions.push({ row: row.id, op: "attach", to: exact.id, receipt_matched: false });
      continue;
    }
    if (exact.type === "review_ref_conflict") {
      actions.push({ row: row.id, op: "insert", hard_rules: ["ref_conflict"], conflict_with: exact.id, ask: [],
                     absorb: null, transfer: { type: "none" } });
      pool.push({ ...row, external_ref: null, status: "needs_review" });
      continue;
    }

    const receipt = receiptMatch(row, pool);
    if (receipt.type === "merge_into") {
      actions.push({ row: row.id, op: "attach", to: receipt.id, receipt_matched: true });
      continue;
    }
    if (receipt.type === "ask") {
      actions.push({ row: row.id, op: "insert", hard_rules: ["multiple_duplicates"], conflict_with: null,
                     ask: receipt.ids, absorb: null, transfer: { type: "none" } });
      pool.push({ ...row, status: "needs_review" });
      continue;
    }

    const absorb = receipt.type === "absorb" ? receipt.id : null;
    const transfer = transferMatch(row, pool, ownAccounts);
    const hard: DedupeHardRule[] = transfer.type === "ask" ? ["multiple_duplicates"] : [];
    actions.push({ row: row.id, op: "insert", hard_rules: hard, conflict_with: null,
                   ask: transfer.type === "ask" ? transfer.ids : [], absorb, transfer });

    // Keep the pool as the database will be after this action.
    if (absorb !== null) update(absorb, { status: "merged", merged_into_id: row.id });
    const group = `batch-group:${row.id}`;
    switch (transfer.type) {
      case "link":
        pool.push({ ...row, kind: "transfer", transfer_group_id: group });
        update(transfer.id, { kind: "transfer", transfer_group_id: group });
        break;
      case "replace_implied": {
        const leg = pool.find((p) => p.id === transfer.id);
        pool.push({ ...row, kind: "transfer", transfer_group_id: leg?.transfer_group_id ?? group });
        update(transfer.id, { status: "merged", merged_into_id: row.id });
        break;
      }
      case "implied_leg":
        pool.push({ ...row, kind: "transfer", transfer_group_id: group });
        pool.push({ ...row, id: `${row.id}#implied`, account_id: transfer.account_id,
                     direction: row.direction === "out" ? "in" : "out", external_ref: null, line_fingerprint: null,
                     kind: "transfer", implied_leg: true, transfer_group_id: group, source_kind: row.source_kind });
        break;
      default:
        pool.push(row);
    }
  }
  return actions;
}
