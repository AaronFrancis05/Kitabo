// Country rules against the owner's labels (B15 step 4). Samples and labels are git-ignored (rules/ai.md),
// so this skips where they are absent, as in CI. Failures name the row ref and column only, never values.
import { currencies, ugCategories, ugCategoryRules, ugMsisdn, ugSmsPatterns } from "@kitabo/country-packs";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fromStatementCandidate, fromTextCandidate } from "../src/categorise/adapters.ts";
import { validateCategoryPack, validateCategoryRules } from "../src/categorise/pack.ts";
import { decideByRules, emptyRuleStats, matchCountryRule } from "../src/categorise/rules.ts";
import type { CategoriseRow } from "../src/categorise/types.ts";
import { airtelPdfText } from "../src/extractors/airtel-pdf.ts";
import { smsRegex, validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { readPdfText } from "../src/pdf/pdf-text.ts";
import { PhoneTokeniser } from "../src/phone-tokens.ts";

const root = fileURLToPath(new URL("../../../evals/samples/", import.meta.url));
const files = { labels: `${root}categories.expected.csv`, pdf: `${root}airtel/airtel-01.pdf`, sms: `${root}sms/sms-samples.txt` };
const present = Object.values(files).every((f) => existsSync(f));

type Label = Record<string, string>;
function parseCsv(text: string): Label[] {
  const cell = (l: string) => {
    const out: string[] = [];
    let cur = "", q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]!;
      if (q) {
        if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
      } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const [head, ...rows] = text.trim().split(/\r?\n/);
  const cols = cell(head!);
  return rows.map((r) => Object.fromEntries(cell(r).map((v, i) => [cols[i]!, v])));
}

async function buildRows(): Promise<Map<string, CategoriseRow>> {
  const rows = new Map<string, CategoriseRow>();
  const read = await readPdfText(new Uint8Array(readFileSync(files.pdf)));
  airtelPdfText(read.pages, { currencyExponent: 0 }).candidates.forEach((c, i) => {
    const ref = `airtel-01:row${String(i + 1).padStart(2, "0")}`;
    rows.set(ref, fromStatementCandidate(c, { ref, provider: "airtel_money", currency: "UGX" }));
  });
  const pack = validateSmsPatterns(ugSmsPatterns);
  const lines = readFileSync(files.sms, "utf8").split(/\r?\n/);
  lines.forEach((line, i) => {
    const h = /^\[([A-Z]\d{2})\] Received: (?:(\d{4}-\d{2}-\d{2})|not supplied)/.exec(line);
    if (!h) return;
    const m = smsRegex(lines[i + 1] ?? "", pack.patterns, { currencies, businessDate: h[2] ?? "2026-12-15", tokeniser: new PhoneTokeniser(ugMsisdn) });
    const c = m?.candidates[0];
    if (m && c) rows.set(`sms:${h[1]}`, fromTextCandidate(c, { ref: `sms:${h[1]}`, sms_pattern: m.patternId }));
  });
  return rows;
}

describe.skipIf(!present)("country rules vs the owner's labels (local only)", () => {
  it("every row labelled country_rule gets that rule's kind, category, counter account and fee; no other row matches a rule", async () => {
    const pack = validateCategoryPack(ugCategories);
    const rules = validateCategoryRules(ugCategoryRules, pack, validateSmsPatterns(ugSmsPatterns).patterns.map((p) => p.id));
    const labels = parseCsv(readFileSync(files.labels, "utf8"));
    const rows = await buildRows();
    const problems: string[] = [];
    const counts = { rule_rows: 0, rule_ok: 0, other_rows: 0, no_candidate: 0 };
    const stats = emptyRuleStats();
    for (const l of labels) {
      const ref = `${l["sample"]}:${l["ref"]}`;
      const row = rows.get(ref);
      if (!row) {
        // notices and text_llm rows have no sms_regex candidate; a rule-labelled row must have one
        counts.no_candidate++;
        if (l["stage"] === "country_rule") problems.push(`${ref}: no candidate`);
        continue;
      }
      const hit = matchCountryRule(row, rules);
      // the full stage chain (no owner rules or own numbers here) must agree with the matcher, fee row included
      const d = decideByRules(row, { categories: pack.categories, pack, countryRules: rules, businessRules: [], ownAccountKeys: [] }, stats);
      if ((d?.rule_id ?? null) !== (hit?.id ?? null)) problems.push(`${ref}: decideByRules disagrees with the matcher`);
      const feeWant = l["fee_kind"] === "" ? null : `${l["fee_kind"]}/${l["fee_category_code"]}`;
      if (hit && feeWant !== null && (row.fee_minor ?? 0n) > 0n && `${d?.fee?.kind}/${d?.fee?.category_code}` !== feeWant) problems.push(`${ref}: fee row`);
      if (l["stage"] !== "country_rule") {
        counts.other_rows++;
        if (hit) problems.push(`${ref}: labelled ${l["stage"]} but matched rule ${hit.id}`);
        continue;
      }
      counts.rule_rows++;
      if (!hit) { problems.push(`${ref}: no rule matched`); continue; }
      const wrong = [
        hit.set.kind !== l["kind"] && "kind",
        hit.set.category_code !== l["category_code"] && "category_code",
        (hit.set.counter_account ?? "") !== l["counter_account"] && "counter_account",
        l["fee_kind"] !== "" && hit.fee !== null && (hit.fee.kind !== l["fee_kind"] || hit.fee.category_code !== l["fee_category_code"]) && "fee",
        l["fee_kind"] !== "" && l["fee_category_code"] !== pack.feeCategoryCode && hit.fee === null && "fee",
      ].filter(Boolean);
      if (wrong.length > 0) problems.push(`${ref} (${hit.id}): ${wrong.join(", ")}`);
      else counts.rule_ok++;
    }
    expect(problems).toEqual([]);
    expect(stats.country_rule_choice_invalid).toBe(0);
    expect(counts).toEqual({ rule_rows: 48, rule_ok: 48, other_rows: 57, no_candidate: 18 + 5 });
  });
});
