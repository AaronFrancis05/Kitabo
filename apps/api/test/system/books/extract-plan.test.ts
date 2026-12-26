// B20 step 6: route → extractSource → planBooks (categorise → planBatch → scoreConfidence → op list).
// Pure apart from a fake LLM. Every statement, SMS and line here is invented; the real airtel-01 sample
// is git-ignored and runs only where it is present (rules/ai.md), reporting counts, never values.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  unavailableImageExtractor, validateCategoryPack, validateCategoryRules, validateReviewPolicy, validateSmsPatterns,
  type AiDeps, type LLM, type LLMRequest, type LLMResponse, type Provider,
} from "@kitabo/ai";
import { ugCategories, ugCategoryRules, ugReviewPolicy, ugSmsPatterns } from "@kitabo/country-packs";
import { businessDate, type DedupeRow } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { extractSource, type Extracted, type SourceInput } from "../../../src/system/books/extract.ts";
import {
  BooksError, parsePrintedTime, pickAccount, planBooks, retentionDeleteAfter, safeSpoken, safeText,
  type BookAccount, type BookOp, type BooksContext, type ExistingQuery,
} from "../../../src/system/books/plan.ts";
import { routePdf, routeSource } from "../../../src/system/books/route.ts";
import { phoneHash } from "../../../src/system/whatsapp/identity.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { airtelPages, BASE_HEADER, BASE_ROWS } from "../../../../../packages/ai/test/airtel-fixtures.ts";
import { memoryLog, MemoryUsageStore } from "../../../../../packages/ai/test/helpers.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BIZ = uuid(1);
const SRC = uuid(2);
const CASH = uuid(10);
const AIRTEL = uuid(11);
const MTN = uuid(12);
const KLA = "Africa/Kampala";
const RECEIVED = "2026-12-15T09:00:00.000Z";
const PEPPER = "b21-test-pepper-0123456789abcdef0123";

const pack = validateCategoryPack(ugCategories);
const smsPack = validateSmsPatterns(ugSmsPatterns);
const countryRules = validateCategoryRules(ugCategoryRules, pack, smsPack.patterns.map((p) => p.id));
const policy = validateReviewPolicy(ugReviewPolicy);
const categoryIds = new Map(pack.seed.map((c, i) => [c.code, uuid(100 + i)]));

const ACCOUNTS: BookAccount[] = [
  { id: CASH, kind: "cash", provider: null, archived: false },
  { id: AIRTEL, kind: "mobile_money", provider: "airtel_money", archived: false },
  { id: MTN, kind: "mobile_money", provider: "mtn_momo", archived: false },
];

function ctx(patch: Partial<BooksContext> = {}): BooksContext {
  return {
    businessId: BIZ, sourceId: SRC, job: { queue: "extract", msgId: 1 }, currency: "UGX", timeZone: KLA, receivedAt: RECEIVED,
    accounts: ACCOUNTS, categoryIds, customCategories: [],
    rules: { categories: pack.categories, pack, countryRules, businessRules: [], ownAccountKeys: [] },
    history: { counterparties: {}, seen_kinds: [], p95_90d_minor_by_kind: {} }, policy, pepper: PEPPER, ...patch,
  };
}
const xctx = { businessId: BIZ, sourceId: SRC, job: { queue: "extract", msgId: 1 }, currency: "UGX", currencyExponent: 0, receivedAt: RECEIVED, timeZone: KLA };

/** A fake LLM that answers by schema: the categoriser leaves every row out (→ default + model_failed). */
function fakeLlm(provider: Provider, text: unknown = null): LLM & { requests: LLMRequest[] } {
  const requests: LLMRequest[] = [];
  return {
    provider, requests,
    capabilities: { pdfInput: provider === "anthropic", imageInput: provider === "anthropic" },
    async complete(req: LLMRequest): Promise<LLMResponse> {
      requests.push(req);
      if (req.schema.id.startsWith("categorise")) return fakeOk(req.model, { rows: [], flags: { instructions_seen: false } });
      if ((req.schema.id.startsWith("text_message") || req.schema.id.startsWith("voice_message")) && text !== null) return fakeOk(req.model, text);
      throw new Error(`unexpected call ${req.schema.id}`);
    },
  };
}
function aiDeps(llm: LLM): AiDeps {
  return {
    llm, usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
    log: memoryLog(), now: () => Date.parse(RECEIVED), rand: () => 0.5,
  };
}

/** What a store would return after the ops were written: the stored rows as the planner sees them. */
function stored(ops: BookOp[], start = 500): DedupeRow[] {
  const ids = new Map<string, string>();
  const groups = new Map<string, string>();
  return ops.flatMap((o, i) => {
    if (o.op !== "insert") return [];
    const id = uuid(start + i);
    ids.set(o.ref, id);
    const t = o.txn;
    const g = t.transfer_group === null ? null : (groups.get(t.transfer_group) ?? groups.set(t.transfer_group, uuid(900 + i)).get(t.transfer_group)!);
    return [{
      id, account_id: t.account_id, external_ref: t.external_ref, direction: t.direction, ref_leg: t.ref_leg,
      amount_minor: BigInt(t.amount_minor), currency: t.currency, occurred_at: t.occurred_at, time_trusted: true,
      business_date: businessDate(new Date(t.occurred_at), KLA), line_fingerprint: t.line_fingerprint, kind: t.kind,
      kind_hint: null, status: t.status, merged_into_id: null, counterparty_key: null, counterparty_name: null,
      source_kind: "statement" as const, counter_account: null, implied_leg: t.confidence_signals.implied_leg === true,
      transfer_group_id: g,
    }];
  });
}

async function run(input: SourceInput, llm: LLM, existing: DedupeRow[] = [], c: BooksContext = ctx()) {
  const ai = aiDeps(llm);
  const extracted = await extractSource(input, xctx, { ai, imageExtractor: unavailableImageExtractor });
  const queries: ExistingQuery[] = [];
  const plan = await planBooks(extracted, c, { ai, loadExisting: async (q) => { queries.push(q); return existing; } });
  return { extracted, plan, queries };
}
const inserts = (ops: BookOp[]) => ops.filter((o): o is Extract<BookOp, { op: "insert" }> => o.op === "insert");
const pdf = (pages = airtelPages(BASE_HEADER, BASE_ROWS)): SourceInput => ({ route: "pdf", pages, bytes: new TextEncoder().encode("%PDF-1.4 fixture") });

// ---------------------------------------------------------------- routing

describe("routeSource / routePdf (aip §2)", () => {
  it("routes by source kind for text and by our sniffed MIME otherwise", () => {
    expect(routeSource({ kind: "text_message", mime: "application/json" })).toBe("text");
    expect(routeSource({ kind: "sms_forward", mime: null })).toBe("text");
    expect(routeSource({ kind: "airtel_statement", mime: "application/pdf" })).toBe("pdf");
    expect(routeSource({ kind: "receipt_image", mime: "image/webp" })).toBe("image");
    expect(routeSource({ kind: "voice_note", mime: "audio/ogg" })).toBe("voice");
    expect(routeSource({ kind: "receipt_image", mime: "image/gif" })).toBe("unsupported");
  });
  it("sends a known layout to its parser, other text to the line reader, scans to the scan reader", () => {
    const airtel = airtelPages(BASE_HEADER, BASE_ROWS);
    expect(routePdf(airtel)).toBe("airtel_pdf_text");
    expect(routePdf([{ ...airtel[0]!, items: airtel[0]!.items.slice(3) }])).toBe("statement_lines_llm");
    expect(routePdf(airtel.map((p) => ({ ...p, scanned: true, items: [] })))).toBe("statement_scan_llm");
    expect(routePdf([])).toBe("statement_scan_llm");
  });
});

// ---------------------------------------------------------------- helpers

describe("parsePrintedTime, safeText, retention, pickAccount", () => {
  it("reads printed statement times strictly", () => {
    expect(parsePrintedTime("2026-12-02 10:03:05")).toEqual({ local: "2026-12-02T10:03:05", timeKnown: true });
    expect(parsePrintedTime("02/12/26 6:03 PM")).toEqual({ local: "2026-12-02T18:03", timeKnown: true });
    expect(parsePrintedTime("02/12/2026 13:45 PM")).toEqual({ local: "2026-12-02T13:45", timeKnown: true });
    expect(parsePrintedTime("12/02/2026 12:05 AM")).toEqual({ local: "2026-02-12T00:05", timeKnown: true });
    expect(parsePrintedTime("2 Dec 2026")).toEqual({ local: "2026-12-02T12:00", timeKnown: false });
    expect(parsePrintedTime("02-December-2026 09:00")).toEqual({ local: "2026-12-02T09:00", timeKnown: true });
    for (const bad of ["yesterday", "31/02/2026", "02/12/26 25:00", "2 Foo 2026", "02/12/26 ten past"]) expect(parsePrintedTime(bad)).toBeNull();
  });
  it("masks phones in excerpts and keeps them ≤ 200 chars (SEC-30)", () => {
    expect(safeText("from 0772123456 and +256701234567 and 752123456, TID 200000000001")).toBe("from [phone] and [phone] and [phone], TID 200000000001");
    expect(safeText("x".repeat(300))).toHaveLength(200);
  });
  it("sets the retention date from the Kampala business date (D3)", () => {
    expect(retentionDeleteAfter(new Date("2026-12-17T22:00:00Z"), KLA, 30)).toBe("2027-01-17");
  });
  it("picks the one wallet of a provider, else review on a fallback (D8)", () => {
    expect(pickAccount(ACCOUNTS, "airtel_money")).toEqual({ account: ACCOUNTS[1], ambiguous: false, assumed: null });
    expect(pickAccount([ACCOUNTS[0]!], "airtel_money")).toEqual({ account: ACCOUNTS[0], ambiguous: true, assumed: "cash" });
    const twoAirtel = [...ACCOUNTS, { id: uuid(9), kind: "mobile_money" as const, provider: "airtel_money" as const, archived: false }];
    expect(pickAccount(twoAirtel, "airtel_money")).toMatchObject({ account: { id: uuid(9) }, ambiguous: true, assumed: null });
    expect(pickAccount(ACCOUNTS, null)).toEqual({ account: ACCOUNTS[0], ambiguous: false, assumed: "cash" });
    expect(() => pickAccount([ACCOUNTS[1]!], null)).toThrow(BooksError);
  });
});

// ---------------------------------------------------------------- statements

describe("an Airtel statement PDF (deterministic parser)", () => {
  it("books every line on the Airtel wallet with proof, an implied cash leg for the withdrawal, money as strings", async () => {
    const llm = fakeLlm("groq");
    const { extracted, plan, queries } = await run(pdf(), llm);
    expect(extracted).toMatchObject({ type: "statement", pdfRoute: "airtel_pdf_text", provider: "airtel_money" });
    expect(plan.outcome).toBe("booked");
    expect(plan.reconciled).toBe(true);
    // No extraction call; at most one categoriser call for the rows no rule decided.
    expect(llm.requests.every((r) => r.schema.id.startsWith("categorise"))).toBe(true);
    expect(llm.requests.length).toBeLessThanOrEqual(1);

    const ins = inserts(plan.ops);
    const main = ins.filter((o) => !o.ref.endsWith("#implied"));
    expect(main.map((o) => o.txn.amount_minor)).toEqual(["2000", "500", "1000"]);
    for (const o of main) {
      expect(o.txn.account_id).toBe(AIRTEL);
      expect(o.txn.extractor_version).toBe("airtel_pdf_text@1.0.1");
      expect(o.locator).toMatchObject({ page: 1 });
      expect(typeof o.txn.balance_after_minor).toBe("string");
      expect(o.txn.external_ref).toMatch(/^\d+$/);
    }
    expect(main[0]!.txn.occurred_at).toBe("2026-12-02T15:03:00.000Z"); // 18:03 Kampala
    // Money Withdrawn → country rule transfer → the cash leg is implied (domain.md §4, invariant 6).
    const withdrawal = main[2]!;
    const implied = ins.find((o) => o.ref === `${withdrawal.ref}#implied`)!;
    expect(withdrawal.txn).toMatchObject({ kind: "transfer", transfer_group: `g:${withdrawal.ref}`, category_id: categoryIds.get("own_transfer") });
    expect(implied.txn).toMatchObject({ kind: "transfer", transfer_group: `g:${withdrawal.ref}`, account_id: CASH, direction: "in", external_ref: null, amount_minor: "1000" });
    expect(implied.txn.confidence_signals.implied_leg).toBe(true);
    // B21 D6: Airtel PDF lines carry a name, never a phone: keyed by name; the implied cash leg has none.
    for (const o of main) expect(o.txn.counterparty).toMatchObject({ by: "name", key: expect.stringMatching(/^[0-9a-f]{64}$/), phone_masked: null });
    expect(implied.txn.counterparty).toBeNull();
    expect(plan.counts).toMatchObject({ inserted: 4, attached: 0 });
    // Invariant 3: the op list serialises (no BigInt) and holds no float.
    expect(() => JSON.stringify(plan.ops)).not.toThrow();
    // The store is asked about the Airtel wallet, the three IDs and a ±2-day window.
    expect(queries[0]).toMatchObject({ accountIds: [AIRTEL], fromDate: "2026-11-30", toDate: "2026-12-06" });
    expect(queries[0]!.externalRefs).toHaveLength(3);
  });

  it("a rerun over its own stored rows inserts nothing and attaches proof (invariant 8, ADR-0017)", async () => {
    const first = await run(pdf(), fakeLlm("groq"));
    const again = await run(pdf(), fakeLlm("groq"), stored(first.plan.ops));
    expect(inserts(again.plan.ops)).toHaveLength(0);
    expect(again.plan.ops.map((o) => o.op)).toEqual(["attach", "attach", "attach", "opening"]); // the writer keeps the earliest opening
    expect(again.plan.counts).toMatchObject({ inserted: 0, attached: 3 });
  });

  it("a statement that doesn't reconcile sends every row to review (invariant 7)", async () => {
    const { plan } = await run(pdf(airtelPages({ ...BASE_HEADER, totalIn: "900" }, BASE_ROWS)), fakeLlm("groq"));
    expect(plan.reconciled).toBe(false);
    const ins = inserts(plan.ops);
    expect(ins.length).toBeGreaterThan(0);
    for (const o of ins) {
      expect(o.txn.status).toBe("needs_review");
      expect(o.txn.confidence_signals.hard_rules).toContain("reconciliation_failed");
    }
  });

  describe("the starting balance (domain.md §3, B25 D9)", () => {
    const opening = (ops: BookOp[]) => ops.filter((o) => o.op === "opening");
    const page = (rows = BASE_ROWS, header = BASE_HEADER) => pdf(airtelPages(header, rows));
    it("a reconciled statement gives its wallet the balance before the first line, on that line's day", async () => {
      const { plan } = await run(pdf(), fakeLlm("groq"));
      expect(opening(plan.ops)).toEqual([{ op: "opening", account_id: AIRTEL, balance_minor: "10000", date: "2026-12-02" }]);
    });
    it("one that doesn't reconcile gives none (invariant 7)", async () => {
      expect(opening((await run(page(BASE_ROWS, { ...BASE_HEADER, totalIn: "900" }), fakeLlm("groq"))).plan.ops)).toEqual([]);
    });
    it("nor does a guessed wallet: none of that provider, or two", async () => {
      const second = { ...ACCOUNTS[1]!, id: uuid(13) };
      for (const accounts of [[ACCOUNTS[0]!, ACCOUNTS[2]!], [...ACCOUNTS, second]]) {
        expect(opening((await run(pdf(), fakeLlm("groq"), [], ctx({ accounts }))).plan.ops)).toEqual([]);
      }
    });
    it("nor one whose first line isn't the earliest, or lies in the future", async () => {
      const swapped = [{ ...BASE_ROWS[0]!, date: "05/12/26" }, ...BASE_ROWS.slice(1)];
      const future = BASE_ROWS.map((r) => ({ ...r, date: r.date.replace("/26", "/27") }));
      for (const rows of [swapped, future]) {
        const { plan } = await run(page(rows), fakeLlm("groq"));
        expect(plan.reconciled).toBe(true);
        expect(opening(plan.ops)).toEqual([]);
      }
    });
  });

  it("with no Airtel wallet the rows land on cash, in review, marked account_ambiguous (D8)", async () => {
    const { plan } = await run(pdf(), fakeLlm("groq"), [], ctx({ accounts: [ACCOUNTS[0]!, ACCOUNTS[2]!] }));
    for (const o of inserts(plan.ops).filter((x) => !x.ref.endsWith("#implied"))) {
      expect(o.txn.account_id).toBe(CASH);
      expect(o.txn.status).toBe("needs_review");
      expect(o.txn.confidence_signals.hard_rules).toContain("extractor:account_ambiguous");
      expect(o.txn.confidence_signals.account_assumed).toBe("cash");
    }
  });

  it("a PDF with no text layer on Groq makes no call and goes to review whole (B12)", async () => {
    const llm = fakeLlm("groq");
    const scanned = airtelPages(BASE_HEADER, BASE_ROWS).map((p) => ({ ...p, scanned: true, items: [] }));
    const { extracted, plan } = await run(pdf(scanned), llm);
    expect(extracted).toMatchObject({ type: "statement", pdfRoute: "statement_scan_llm", scanReason: "provider_cannot_read_pdf" });
    expect(plan).toMatchObject({ outcome: "unreadable", ops: [], reason: "provider_cannot_read_pdf" });
    expect(llm.requests).toHaveLength(0);
  });

  it("a multi-page scan on a PDF-capable provider makes no call until pages can be split", async () => {
    const llm = fakeLlm("anthropic");
    const scanned = [1, 2].map((page) => ({ page, width: 612, height: 792, scanned: true, items: [] }));
    const { plan } = await run(pdf(scanned), llm);
    expect(plan).toMatchObject({ outcome: "unreadable", reason: "multi_page_scan_unsplit" });
    expect(llm.requests).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- text and SMS

describe("a forwarded SMS and a typed line", () => {
  const SMS = "PAID UGX 6,000 to AM Global Pay Charge UGX 150, TID 171234567802. Bal UGX 1,350 Date: 09-December-2026 10:00. https://bit.ly/AbC123";

  it("an SMS a country-pack pattern reads makes no extraction call and keeps its provider ID and fee leg", async () => {
    const llm = fakeLlm("groq");
    const { extracted, plan } = await run({ route: "text", message: SMS }, llm);
    expect(extracted.type).toBe("text");
    const x = extracted as Extract<Extracted, { type: "text" }>;
    expect(x.extraction.sms_pattern).not.toBeNull();
    expect(llm.requests.every((r) => r.schema.id.startsWith("categorise"))).toBe(true);
    const ins = inserts(plan.ops);
    const main = ins.find((o) => o.txn.ref_leg === "main" && !o.ref.endsWith("#implied"))!;
    expect(main.txn).toMatchObject({ account_id: AIRTEL, amount_minor: "6000", external_ref: "171234567802", prompt_version: expect.any(String) });
    expect(main.locator).toEqual({ char_start: expect.any(Number), char_end: expect.any(Number) });
    const fee = ins.find((o) => o.txn.ref_leg === "fee")!;
    expect(fee.txn).toMatchObject({ kind: "fee", direction: "out", amount_minor: "150", external_ref: "171234567802", account_id: AIRTEL });
    expect(fee.txn.category_id).toBe(categoryIds.get(pack.feeCategoryCode));
  });

  it("B21 D6: an SMS phone becomes the counterparty's phone_hash + mask; the fee leg has no counterparty", async () => {
    const SENT = "SENT UGX 25,000 to JANE DOE on 256772123456. Fee UGX 500.0 Bal UGX 12,345. TID 111122223333";
    const { plan } = await run({ route: "text", message: SENT }, fakeLlm("groq"));
    const ins = inserts(plan.ops);
    const main = ins.find((o) => o.txn.ref_leg === "main" && !o.ref.endsWith("#implied"))!;
    expect(main.txn.counterparty).toEqual({ key: phoneHash(PEPPER, "+256772123456"), by: "phone", display_name: "JANE DOE", phone_masked: "2567XXXXX456" });
    expect(ins.find((o) => o.txn.ref_leg === "fee")!.txn.counterparty).toBeNull();
    expect(JSON.stringify(plan.ops)).not.toContain("772123456"); // invariant 12
  });

  it("a typed line goes to text_llm once and lands on cash, marked as an assumption", async () => {
    const answer = {
      intent: "record_transaction", language: "en", flags: { instructions_seen: false },
      transactions: [{ amount_text: "200k", amount_number: "200000", direction: "out", occurred_text: null, occurred_date: null,
        counterparty_name: null, phone_token: null, description: "paid rent 200k" }],
    };
    const llm = fakeLlm("groq", answer);
    const { plan } = await run({ route: "text", message: "paid rent 200k" }, llm);
    expect(llm.requests.filter((r) => r.schema.id.startsWith("text_message"))).toHaveLength(1);
    const [o] = inserts(plan.ops);
    expect(o!.txn).toMatchObject({ account_id: CASH, amount_minor: "200000", direction: "out", external_ref: null, extractor_version: expect.stringMatching(/^text_llm@/) });
    expect(o!.txn.prompt_version).toMatch(/^text_message@/);
    expect(o!.txn.confidence_signals.account_assumed).toBe("cash");
    expect(o!.excerpt).toBe("paid rent 200k");
  });

  it("an amount in another currency is never written: the books hold UGX only (found live in s63)", async () => {
    const tx = (amount_text: string, amount_number: string, description: string) => ({
      amount_text, amount_number, direction: "out", occurred_text: null, occurred_date: null,
      counterparty_name: null, phone_token: null, description,
    });
    const only = { intent: "record_transaction", language: "en", flags: { instructions_seen: false }, transactions: [tx("USD 23.60", "23.60", "paid USD 23.60")] };
    const { plan } = await run({ route: "text", message: "paid USD 23.60" }, fakeLlm("groq", only));
    expect(plan).toMatchObject({ outcome: "unreadable", ops: [], reason: "foreign_currency", counts: { skipped_no_amount: 1 } });

    const mixed = { ...only, transactions: [tx("USD 23.60", "23.60", "paid USD 23.60"), tx("5,000", "5000", "airtime 5,000")] };
    const { plan: p2 } = await run({ route: "text", message: "paid USD 23.60 and airtime 5,000" }, fakeLlm("groq", mixed));
    const ins = inserts(p2.ops);
    expect(ins).toHaveLength(1);
    expect(ins[0]!.txn).toMatchObject({ amount_minor: "5000", currency: "UGX" });
    expect(p2.counts.skipped_no_amount).toBe(1);
  });

  it("a text that records no money is not booked", async () => {
    const answer = { intent: "other", language: "en", flags: { instructions_seen: false }, transactions: [] };
    const { plan } = await run({ route: "text", message: "what is the weather" }, fakeLlm("groq", answer));
    expect(plan).toMatchObject({ outcome: "not_bookkeeping", ops: [] });
  });
});

// ---------------------------------------------------------------- images and voice (D4)

describe("a receipt photo and a voice note wait", () => {
  const image: SourceInput = { route: "image", mediaType: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff]), width: 100, height: 100 };
  it("on Groq the provider can't read images: no call", async () => {
    const llm = fakeLlm("groq");
    const { extracted, plan } = await run(image, llm);
    expect(extracted).toEqual({ type: "waiting", waitingFor: "image_model", reason: "provider_cannot_read_images" });
    expect(plan).toMatchObject({ outcome: "waiting", ops: [] });
    expect(llm.requests).toHaveLength(0);
  });
  it("on Anthropic with no extractor registered yet: no call", async () => {
    const llm = fakeLlm("anthropic");
    const { extracted } = await run(image, llm);
    expect(extracted).toEqual({ type: "waiting", waitingFor: "image_model", reason: "no_image_extractor" });
    expect(llm.requests).toHaveLength(0);
  });
  it("a voice note waits for B22", async () => {
    const { extracted } = await run({ route: "voice" }, fakeLlm("groq"));
    expect(extracted).toEqual({ type: "waiting", waitingFor: "voice_model", reason: "no_voice_model" });
  });
});

// ---------------------------------------------------------------- B22: a voice note Sunbird heard

describe("a voice note with a transcript (B22 step 8)", () => {
  const tx = (amount_text: string, amount_number: string, description: string, direction = "out") => ({
    amount_text, amount_number, direction, occurred_text: null, occurred_date: null, counterparty_name: null, phone_token: null, description,
  });
  const said = (transactions: unknown[], intent = "record_transaction") => ({ intent, language: "lg", flags: { instructions_seen: false }, transactions });
  const heard = (text: string, segments: { start_ms: number; end_ms: number; text: string }[] | null = null): SourceInput =>
    ({ route: "voice_transcript", transcript: { text, segments }, durationMs: 9_000 });

  it("books a spoken payment for review, proved by where it was said in the clip (invariants 5, 7)", async () => {
    const text = "good morning. paid rent 45,000";
    const llm = fakeLlm("groq", said([tx("45,000", "45000", "paid rent 45,000")]));
    const { plan } = await run(heard(text, [{ start_ms: 0, end_ms: 2_000, text: "good morning." }, { start_ms: 2_000, end_ms: 6_500, text: "paid rent 45,000" }]), llm);
    expect(llm.requests.filter((r) => r.schema.id.startsWith("voice_message"))).toHaveLength(1);
    expect(llm.requests.filter((r) => r.schema.id.startsWith("text_message"))).toHaveLength(0);
    const [o] = inserts(plan.ops);
    expect(o!.locator).toEqual({ start_ms: 2_000, end_ms: 6_500 });
    expect(o!.excerpt).toContain("45,000");
    expect(o!.txn).toMatchObject({ amount_minor: "45000", direction: "out", status: "needs_review", extractor_version: "voice_llm@1.0.0", prompt_version: "voice_message@1" });
    expect(o!.txn.confidence_bp).toBeLessThan(8000);
    expect(plan).toMatchObject({ outcome: "booked", unpriced: [] });
  });

  it("with no segments the proof is the whole clip", async () => {
    const { plan } = await run(heard("paid rent 45,000"), fakeLlm("groq", said([tx("45,000", "45000", "paid rent 45,000")])));
    expect(inserts(plan.ops)[0]!.locator).toEqual({ start_ms: 0, end_ms: 9_000 });
  });

  it("an amount heard with no digits or readable words is not booked: the plan lists what was heard (D2)", async () => {
    const text = "nguze sukaali wa mmmm";
    const { plan } = await run(heard(text), fakeLlm("groq", said([tx("mmmm", "5000", "bought sugar")])));
    expect(plan).toMatchObject({ outcome: "unreadable", reason: "no_amount", ops: [], counts: { skipped_no_amount: 1 } });
    expect(plan.unpriced).toHaveLength(1);
    expect(plan.unpriced[0]!.length).toBeGreaterThan(0);
  });

  it("one payment heard, one not: the first is booked and the second is listed", async () => {
    const text = "paid rent 45,000 and bought sugar for mmmm";
    const { plan } = await run(heard(text), fakeLlm("groq", said([tx("45,000", "45000", "paid rent"), tx("mmmm", "5000", "bought sugar")])));
    expect(plan.outcome).toBe("booked");
    expect(inserts(plan.ops)).toHaveLength(1);
    expect(plan.unpriced).toHaveLength(1);
  });

  it("B31 D9: a spoken question, correction or anything else keeps its label; a spoken notice is unheard (s78)", async () => {
    for (const intent of ["question_about_books", "correction", "other"] as const) {
      const { plan } = await run(heard("mmm hello eh"), fakeLlm("groq", said([], intent)));
      expect(plan).toMatchObject({ outcome: "not_bookkeeping", reason: intent, ops: [] });
    }
    const { plan } = await run(heard("mmm hello eh"), fakeLlm("groq", said([], "notice")));
    expect(plan).toMatchObject({ outcome: "unreadable", reason: "voice_not_money", ops: [] });
  });

  it("phones read out in groups are masked in what the owner and the excerpt see (invariant 12)", () => {
    expect(safeSpoken("pay 0772 123 456 rent")).toBe("pay [phone] rent");
    expect(safeSpoken("pay +256 77 212 3456 now")).toBe("pay [phone] now");
    expect(safeSpoken("x".repeat(300))).toHaveLength(200);
  });

  it("typed text keeps its own planner: no unpriced list", async () => {
    const { plan } = await run({ route: "text", message: "bought sugar" }, fakeLlm("groq", said([tx("sugar", "5000", "bought sugar")])));
    expect(plan.unpriced).toEqual([]);
  });
});

// ---------------------------------------------------------------- the real sample (local only)

const dir = fileURLToPath(new URL("../../../../../evals/samples/airtel/", import.meta.url));
const sample = `${dir}airtel-01.pdf`;

describe.skipIf(!existsSync(sample))("airtel-01 sample (local)", () => {
  it("plans 57 proven rows, and a rerun inserts none", async () => {
    const { readPdfText } = await import("@kitabo/ai/pdf");
    const bytes = new Uint8Array(readFileSync(sample));
    const read = await readPdfText(bytes);
    expect(read.status).toBe("ok");
    const input: SourceInput = { route: "pdf", pages: read.pages, bytes };
    const { plan } = await run(input, fakeLlm("groq"));
    const main = inserts(plan.ops).filter((o) => !o.ref.endsWith("#implied"));
    expect(main).toHaveLength(57);
    expect(plan.reconciled).toBe(true);
    expect(main.every((o) => "page" in o.locator && o.txn.account_id === AIRTEL)).toBe(true);
    const again = await run(input, fakeLlm("groq"), stored(plan.ops));
    expect(inserts(again.plan.ops)).toHaveLength(0);
    expect(again.plan.counts.attached).toBe(57);
    expect(plan.ops.filter((o) => o.op === "opening")).toHaveLength(1); // B25 D9
  });
});
