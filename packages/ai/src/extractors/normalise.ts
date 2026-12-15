// Code parses every amount the model copied (aip §1, ADR-0008 §6, invariant 3). Statement text
// carries currency marks, signs and CR/DR that an owner's typed amount doesn't, so they are
// stripped here and the rest goes to the domain parser. A sign is only a hint, never trusted
// over `direction`: a disagreement becomes a flag that sends the line to review.
import { parseAmountText, type ParseAmountFailure } from "@kitabo/domain";

export type StatementSign = "in" | "out";

export type StatementAmountResult =
  | { ok: true; minor: bigint; sign: StatementSign | null }
  | { ok: false; reason: ParseAmountFailure | "conflicting_sign" };

// Currency marks seen on Ugandan statements and receipts: "UGX 25,000", "Shs. 25,000", "25,000/=".
const CURRENCY_PREFIX = /^(?:ugx|ush|shs?)\.?\s*/i;
const CURRENCY_SUFFIX = /\s*(?:ugx|ush|shs?\.?|\/=)$/i;
const CRDR = /\s*\b(cr|dr)\.?$/i;

export function parseStatementAmount(text: string, exponent: number): StatementAmountResult {
  let s = text.trim();
  const signs: StatementSign[] = [];

  const crdr = CRDR.exec(s);
  if (crdr) {
    signs.push(crdr[1]!.toLowerCase() === "cr" ? "in" : "out");
    s = s.slice(0, crdr.index).trim();
  }
  if (/^\(.*\)$/.test(s)) {
    signs.push("out"); // accounting negative: (25,000)
    s = s.slice(1, -1).trim();
  }
  const lead = /^([+\-−])\s*/.exec(s);
  if (lead) {
    signs.push(lead[1] === "+" ? "in" : "out");
    s = s.slice(lead[0].length);
  }
  s = s.replace(CURRENCY_PREFIX, "").replace(CURRENCY_SUFFIX, "").trim();
  // A sign may also sit after the currency mark: "UGX -25,000".
  const inner = /^([+\-−])\s*/.exec(s);
  if (inner) {
    signs.push(inner[1] === "+" ? "in" : "out");
    s = s.slice(inner[0].length);
  }

  if (new Set(signs).size > 1) return { ok: false, reason: "conflicting_sign" };
  const parsed = parseAmountText(s, exponent);
  if (!parsed.ok) return parsed;
  return { ok: true, minor: parsed.minor, sign: signs[0] ?? null };
}

/** True when a printed sign or CR/DR says the opposite of the model's `direction`. */
export function signDisagrees(sign: StatementSign | null, direction: StatementSign): boolean {
  return sign !== null && sign !== direction;
}
