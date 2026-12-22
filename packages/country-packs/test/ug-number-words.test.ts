import { parseAmountWords } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { ugNumberWords } from "../src/index.ts";

const read = (text: string, exponent = 0) => parseAmountWords(text, exponent, ugNumberWords);

describe("Luganda number words: accepted", () => {
  const cases: [string, bigint][] = [
    // Sunbird transcripts of the B22 voice notes, values confirmed by the speaker (V102)
    ["mitwalo asatu", 300_000n],
    ["mitwalo kkumi n'ebiri", 120_000n],
    ["mitwalo ebiri mu enkumi ttaano", 25_000n],
    ["kanaana bitaano", 8_500n],
    ["mitwalo etaano", 50_000n],
    // the wording the speaker was given
    ["emitwalo ena mu enkumi ttaano", 45_000n],
    // the user's own wording (s76)
    ["omutwalo gumu mu enkumi ttaano", 15_000n],
    ["emitwalo kkumi nagumu", 110_000n],
    ["emitwalo kumi neebiri", 120_000n],
    ["emitwalo kkumi neebiri mu enkumi ttaano", 125_000n],
    // published examples (V103)
    ["nkumi bbiri mu bikumi bitaano", 2_500n],
    ["nkumi bbiri mu bitaano", 2_500n],
    ["kasanvu mu bikumi bitaano", 7_500n],
    ["kasanvu mu lukaaga", 7_600n],
    ["lukumi mu abiri", 1_020n],
    ["akakadde", 1_000_000n],
    ["obukadde busatu", 3_000_000n],
    ["obukadde kkumi", 10_000_000n],
    // built from the same rules
    ["omutwalo gumu", 10_000n],
    ["omutwalo mu enkumi ttaano", 15_000n],
    ["mitwalo esatu", 30_000n],
    ["mitwalo amakumi asatu", 300_000n],
    ["mitwalo kkumi n’emu", 110_000n],
    ["mitwalo mwenda mu kenda mu lwenda", 99_900n],
    ["akasiriivu mu mitwalo ebiri", 120_000n],
    ["akakadde kamu mu obusiriivu butaano", 1_500_000n],
    ["Mitwalo etaano.", 50_000n],
    ["mitwalo etano", 50_000n],
  ];
  it.each(cases)("%s → %s", (text, minor) => {
    expect(read(text)).toEqual({ ok: true, minor });
  });
});

describe("English number words: accepted", () => {
  it.each([
    ["five thousand", 5_000n],
    ["forty-five thousand", 45_000n],
    ["Forty five thousand shillings.", 45_000n],
    ["eight thousand five hundred", 8_500n],
    ["eight thousand and five hundred", 8_500n],
    ["three hundred thousand", 300_000n],
    ["one hundred and twenty thousand", 120_000n],
    ["a hundred thousand", 100_000n],
    ["a thousand", 1_000n],
    ["two million three hundred thousand", 2_300_000n],
    ["nine hundred", 900n],
  ])("%s → %s", (text, minor) => {
    expect(read(text)).toEqual({ ok: true, minor });
  });
});

describe("anything unclear is refused, never guessed", () => {
  it.each([
    "mitwalo ennamwe nkumi ttaano", // a real mis-hearing of 45,000 (V102)
    "mitwalo", // how many?
    "mitwalo satu", // 30,000 or 300,000?
    "mitwalo ena mu etaano", // 45,000 or 40,005?
    "nkumi ttaano mu mitwalo ebiri", // powers of ten out of order
    "kanaana nkumi bbiri", // two counts of thousands
    "mitwalo ebiri, kanaana", // two amounts
    "mitwalo ebiri three thousand", // mixed languages
    "wa mitwalo etaano",
    "mitwalo 4",
    "emitwalo kkumi nabiri", // "abiri" counts tens, not emitwalo
    "emitwalo kkumi ebiri", // no "and"
    "lukumi mu bikumi bibiri mu", // cut off
    "five thousand two million",
    "five thousand or six thousand",
    "five hundred and",
    "eighty five hundred",
    "half a million",
    "one point five million",
    "thousand",
    "constructor",
    "mu",
    "",
    "   ",
    "five ".repeat(60),
  ])("%j", (text) => {
    expect(read(text)).toEqual({ ok: false, reason: "not_number_words" });
  });

  it.each(["ssatu", "kkumi", "abiri", "five", "forty-five"])("%j is a count, not an amount", (text) => {
    expect(read(text).ok).toBe(false);
  });
});

it("scales by the currency's minor unit", () => {
  expect(read("five thousand", 2)).toEqual({ ok: true, minor: 500_000n });
  expect(() => read("five thousand", -1)).toThrow(RangeError);
});

it("no two words in one role collapse to the same spelling", () => {
  const squash = (w: string) => w.replace(/(.)\1+/g, "$1");
  const { digits, fixed, scales, ten, connectors } = ugNumberWords;
  const words = [...Object.keys(digits), ...Object.keys(fixed), ten, ...connectors, ...scales.flatMap((s) => [...s.singular, ...s.plural])].map(squash);
  expect(new Set(words).size).toBe(words.length);
});
