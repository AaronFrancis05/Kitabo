// The real airtel-01 sample (B11 pass mark, evals/samples/README.md). Samples are git-ignored
// (rules/ai.md), so this skips where the file is absent, as in CI. Mismatches report only the
// row number and column name, never the sample's values.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { airtelPdfText, detectAirtelLayout } from "../src/extractors/airtel-pdf.ts";
import { readPdfText } from "../src/pdf/pdf-text.ts";

const dir = fileURLToPath(new URL("../../../evals/samples/airtel/", import.meta.url));
const pdf = `${dir}airtel-01.pdf`;
const present = existsSync(pdf);

describe.skipIf(!present)("airtel-01 sample", () => {
  it("matches every row of the expected CSV and the expected totals", async () => {
    const read = await readPdfText(new Uint8Array(readFileSync(pdf)));
    expect(read.status).toBe("ok");
    expect(detectAirtelLayout(read.pages)).toBe(true);
    const res = airtelPdfText(read.pages, { currencyExponent: 0 });

    const [head, ...rows] = readFileSync(`${dir}airtel-01.expected.csv`, "utf8").trim().split(/\r?\n/);
    const cols = head!.split(",");
    const want = rows.map((r) => r.split(","));
    expect(want.every((w) => w.length === cols.length)).toBe(true);
    expect(res.candidates.length).toBe(want.length);

    const got = res.candidates.map((c) => [
      `${c.occurred_local}:00+03:00`, // Africa/Kampala is UTC+3; the CSV prints local time with its offset
      c.provider_txn_type ?? "",
      c.counterparty.name ?? "",
      c.external_ref ?? "",
      c.direction === "in" ? String(c.amount_minor) : "0",
      c.direction === "out" ? String(c.amount_minor) : "0",
      String(c.balance_after_minor),
    ]);
    const mismatches: string[] = [];
    got.forEach((g, i) => g.forEach((v, j) => {
      if (v !== want[i]![j]) mismatches.push(`row ${i + 1} ${cols[j]}`);
    }));
    expect(mismatches).toEqual([]);

    const totals = JSON.parse(readFileSync(`${dir}airtel-01.expected.json`, "utf8")) as Record<string, number | string>;
    const sum = (d: "in" | "out") => res.candidates.filter((c) => c.direction === d).reduce((a, c) => a + c.amount_minor!, 0n);
    expect({
      count: res.candidates.length,
      credit: sum("in"),
      debit: sum("out"),
      opening: res.statement?.opening_balance_text?.replace(/,/g, ""),
      closing: res.statement?.closing_balance_text?.replace(/,/g, ""),
      last3: res.statement?.wallet_last3,
    }).toEqual({
      count: totals.transaction_count,
      credit: BigInt(totals.total_credit_ugx!),
      debit: BigInt(totals.total_debit_ugx!),
      opening: String(totals.opening_balance_ugx),
      closing: String(totals.closing_balance_ugx),
      last3: String(totals.account_number).slice(-3),
    });

    expect(res.status).toBe("ok");
    expect(res.reconciliation?.ok).toBe(true);
    expect(res.candidates.every((c) => !c.needs_review)).toBe(true);
  });
});
