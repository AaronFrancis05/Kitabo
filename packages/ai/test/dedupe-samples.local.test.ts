// B16 against the real SMS samples (V76, evals/samples/sms). Samples are git-ignored (rules/ai.md), so this
// skips where the file is absent, as in CI. It reports sample ids and counts only, never text, amounts or IDs.
// V76: one ID can be two movements (T12 + T13, T15 + T16); one own-account move can have two IDs
// (A11 + T01, R16 + C03, R17 + C06).
import { currencies, ugMsisdn, ugSmsPatterns } from "@kitabo/country-packs";
import { planBatch, type DedupeRow, type OwnAccount } from "@kitabo/domain";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { smsRegex, validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { PhoneTokeniser } from "../src/phone-tokens.ts";

const file = fileURLToPath(new URL("../../../evals/samples/sms/sms-samples.txt", import.meta.url));
const present = existsSync(file);
const FALLBACK_RECEIVED = "2026-12-15";

const OWN: OwnAccount[] = [
  { id: "mtn", kind: "mobile_money", provider: "mtn_momo" },
  { id: "airtel", kind: "mobile_money", provider: "airtel_money" },
  { id: "card", kind: "bank", provider: null },
];
/** The SMS sender's pack provider → the owner's account it moves money on. MoMo Advance moves the MTN wallet. */
function accountOf(provider: string | null): string {
  if (provider === null) throw new Error("no provider");
  if (provider.startsWith("mtn_")) return "mtn";
  if (provider === "airtel_card") return "card";
  if (provider === "airtel_money") return "airtel";
  throw new Error(`unmapped provider ${provider}`);
}
/**
 * Stand-in for B15's own-account rule, which needs the owner's own phone tokens: A11 is money sent to
 * the owner's own MTN number, so the categoriser files it as a transfer.
 */
const CATEGORISED_TRANSFER = new Set(["A11"]);

function readSamples(): Map<string, { received: string; sms: string }> {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const out = new Map<string, { received: string; sms: string }>();
  lines.forEach((line, i) => {
    const h = /^\[([A-Z]\d{2})\] Received: (?:(\d{4}-\d{2}-\d{2})|not supplied)/.exec(line);
    if (h) out.set(h[1] ?? "", { received: h[2] ?? FALLBACK_RECEIVED, sms: lines[i + 1] ?? "" });
  });
  return out;
}

function rowsFor(ids: readonly string[]): DedupeRow[] {
  const pack = validateSmsPatterns(ugSmsPatterns);
  const samples = readSamples();
  return ids.map((id) => {
    const s = samples.get(id);
    if (!s) throw new Error(`sample ${id} missing`);
    const tx = smsRegex(s.sms, pack.patterns, { currencies, businessDate: s.received, tokeniser: new PhoneTokeniser(ugMsisdn) });
    const c = tx?.candidates[0];
    if (!c || c.amount_minor === null || c.currency === null) throw new Error(`sample ${id} did not extract`);
    return {
      id, account_id: accountOf(c.provider), external_ref: c.external_ref, direction: c.direction, ref_leg: "main",
      amount_minor: c.amount_minor, currency: c.currency, occurred_at: `${c.business_date}T09:00:00Z`,
      time_trusted: c.time_known, business_date: c.business_date, line_fingerprint: null,
      kind: CATEGORISED_TRANSFER.has(id) ? "transfer" : null, kind_hint: c.kind_hint, status: "needs_review",
      merged_into_id: null, counterparty_key: c.counterparty.phone_token, counterparty_name: c.counterparty.name,
      source_kind: "sms", counter_account: null, implied_leg: false, transfer_group_id: null,
    };
  });
}

describe.skipIf(!present)("B16 de-duplication on the real SMS samples (local only)", () => {
  it("one ID, two movements: T12–T13 and T15–T16 give 4 rows, not 2", () => {
    const rows = rowsFor(["T12", "T13", "T15", "T16"]);
    expect(rows[0]!.external_ref).toBe(rows[1]!.external_ref); // the V76 premise holds on the samples
    expect(rows[2]!.external_ref).toBe(rows[3]!.external_ref);
    const plan = planBatch(rows, [], OWN);
    const inserts = plan.filter((a) => a.op === "insert" && a.hard_rules.length === 0).map((a) => a.row);
    expect(inserts).toEqual(["T12", "T13", "T15", "T16"]);
    console.log(`dedupe samples: ${inserts.length}/4 kept as separate movements`);
  });

  it("two IDs, one transfer: A11 + T01, R16 + C03, R17 + C06 give 3 links", () => {
    const pairs = [["A11", "T01"], ["R16", "C03"], ["R17", "C06"]] as const;
    const plan = planBatch(rowsFor(pairs.flat()), [], OWN);
    const links = plan.flatMap((a) => (a.op === "insert" && a.transfer.type === "link" ? [[a.transfer.id, a.row].sort().join("+")] : []));
    expect(links.sort()).toEqual(pairs.map((p) => [...p].sort().join("+")).sort());
    expect(plan.filter((a) => a.op === "insert" && a.hard_rules.length > 0)).toEqual([]);
    console.log(`dedupe samples: ${links.length}/3 own-account pairs linked`);
  });
});
