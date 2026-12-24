import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Flow, moneyText } from "../src/ui/money.tsx";

const sample = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "design", "d5", "strings.json"), "utf8")) as { money_strings: string[] };
const ugx = (minor: string) => ({ minor, currency: "UGX" });
const shown = (minor: string, flow?: Flow) => {
  const { code, figure } = moneyText(ugx(minor), flow);
  return `${code}\u00a0${figure}`;
};

describe("money on screen", () => {
  it.each(sample.money_strings)("is written as in Figma: %s", (text) => {
    const minor = text.replaceAll(/\D/g, "");
    const flow = text.startsWith("+") ? "in" : text.startsWith("-") ? "out" : undefined;
    expect(shown(minor, flow)).toBe(text.replaceAll(" ", "\u00a0"));
  });

  it("is read aloud in words, with the sign said (F02 D9)", () => {
    expect(moneyText(ugx("45000"), "out").spoken).toBe("minus 45,000 Uganda shillings");
    expect(moneyText(ugx("30000"), "in").spoken).toBe("plus 30,000 Uganda shillings");
    expect(moneyText(ugx("652000")).spoken).toBe("652,000 Uganda shillings");
    expect(moneyText(ugx("-1200")).spoken).toBe("minus 1,200 Uganda shillings"); // a loss
    expect(moneyText(ugx("0"), "in").spoken).toBe("0 Uganda shillings");
  });

  it("keeps every digit of an amount a float can't hold (invariant 3)", () => {
    expect(shown("9007199254740993", "out")).toBe("-UGX\u00a09,007,199,254,740,993");
    expect(moneyText(ugx("9007199254740993")).spoken).toBe("9,007,199,254,740,993 Uganda shillings");
  });

  it("throws rather than guess", () => {
    expect(() => moneyText({ minor: "100", currency: "KES" })).toThrow("Unknown currency: KES");
    expect(() => moneyText(ugx("12.5"))).toThrow("whole number");
    expect(() => moneyText(ugx("-5"), "out")).toThrow("no sign of its own");
  });
});
