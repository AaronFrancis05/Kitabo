import { z } from "zod";

/**
 * Money on the wire (ADR-0008 §4, invariant 3): integer minor units as a canonical decimal
 * *string*, because JSON numbers lose precision above 2^53 (V37). Never a float, never a number.
 * Negative is allowed for balances; transaction amounts are positive with a separate direction.
 */
export const MoneyWire = z.object({
  minor: z.string().regex(/^-?(0|[1-9][0-9]*)$/, "integer minor units as a string"),
  currency: z.string().regex(/^[A-Z]{3}$/, "ISO 4217 code"),
});
export type MoneyWire = z.infer<typeof MoneyWire>;

export function moneyToWire(minor: bigint, currency: string): MoneyWire {
  return MoneyWire.parse({ minor: minor.toString(), currency });
}

export function moneyFromWire(wire: MoneyWire): { minor: bigint; currency: string } {
  const w = MoneyWire.parse(wire);
  return { minor: BigInt(w.minor), currency: w.currency };
}
