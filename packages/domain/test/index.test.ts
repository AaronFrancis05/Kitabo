import { expect, it } from "vitest";
import * as domain from "../src/index.ts";
import * as display from "../src/display.ts";

it("exports the public API from the root, and display separately", () => {
  expect(domain.DOMAIN_PACKAGE).toBe("@kitabo/domain");
  for (const name of ["money", "divRound", "mulBp", "parseAmountText", "businessDate", "fiscalYear", "plEffect", "periodTotals", "resolvePeriod", "checkTransferPair", "validateTaxRules", "estimateTax", "planBatch", "exactMatch", "transferMatch"]) {
    expect(typeof (domain as Record<string, unknown>)[name], name).toBe("function");
  }
  expect("formatMoney" in domain).toBe(false); // apps/web reaches display through @kitabo/domain/display only
  expect(typeof display.formatMoney).toBe("function");
});
