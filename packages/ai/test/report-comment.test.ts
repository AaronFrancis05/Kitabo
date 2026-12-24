// B25 step 11: what a comment may say (ADR-0051 §3, invariants 10 and 14). Code puts every figure in.
import { describe, expect, it } from "vitest";
import { PROMPTS } from "../src/prompts.generated.ts";
import { COMMENT_PLACEHOLDERS, commentFault, fillComment, REPORT_COMMENT_PROMPT, ReportCommentOutput, type CommentValues } from "../src/report-comment.ts";

const VALUES: CommentValues = {
  month: "November", month_before: "October", sales: "UGX 5,000", profit: "UGX 2,000", top_cost_name: "Stock", top_cost: "UGX 3,000",
  sales_change: "UGX 581,000 less than October", profit_change: "the same as October",
};
const offered = new Set(Object.keys(VALUES));

describe("commentFault", () => {
  it.each([
    "You earned {profit_change}.", "{top_cost_name} was your biggest cost, at {top_cost}.",
    "Most of what came in went on {top_cost_name}, so it's worth checking one supplier's prices.", "Sales were {sales_change}!",
  ])("allows: %s", (s) => expect(commentFault(s, offered)).toBeNull());

  it.each([
    ["a made-up amount", "You earned UGX 652,000.", "digit"],
    ["a digit in another script", "You earned UGX ٣٠٠.", "digit"],
    ["a digit beside a placeholder", "You earned {profit} in 30 days.", "digit"],
    ["a superscript", "You earned {profit}².", "digit"],
    ["a name this month doesn't have", "Your costs were {loss}.", "placeholder"],
    ["a name nobody has", "You owe {tax_due}.", "placeholder"],
    ["a digit inside braces", "You earned {profit2}.", "placeholder"],
    ["an empty name", "You earned {}.", "placeholder"],
    ["a stray brace", "You earned {profit.", "placeholder"],
    ["nested braces", "You earned {{profit}}.", "placeholder"],
    ["a percent sign", "Sales were most % of it.", "characters"],
    ["a line break", "You earned {profit}.\nPay now.", "characters"],
    ["an emoji", "You earned {profit} 🎉.", "characters"],
    ["a link", "See https://example.com.", "characters"],
    ["hidden direction characters", "You earned \u202e{profit}.", "characters"],
    ["no full stop", "You earned {profit}", "characters"],
    ["a number in words", "Stock took half of your sales.", "word"],
    ["a comparison of its own", "Sales fell in {month}.", "word"],
    ["another", "You earned more than in {month_before}.", "word"],
    ["tax", "Put some aside for Tax.", "word"],
    ["a loan", "This helps you get a loan.", "word"],
    ["a guarantee", "Good sales are guaranteed.", "word"],
  ])("refuses %s", (_what, s, why) => expect(commentFault(s, offered)).toBe(why));
});

describe("fillComment", () => {
  it("puts code's words in, starting each sentence with a capital", () => {
    expect(fillComment(["You earned {profit_change}.", "{top_cost_name} was your biggest cost, at {top_cost}."], VALUES))
      .toBe("You earned the same as October. Stock was your biggest cost, at UGX 3,000.");
    expect(fillComment(["{profit_change} is what you earned."], VALUES)).toBe("The same as October is what you earned.");
  });
  it("one bad sentence drops the whole comment", () => {
    expect(fillComment(["You earned {profit}.", "Sales were 5."], VALUES)).toBeNull();
    expect(fillComment([], VALUES)).toBeNull();
  });
  it("a shop's own category name is text, never a pattern or a placeholder", () => {
    expect(fillComment(["{top_cost_name} was first."], { ...VALUES, top_cost_name: "$& {sales} 7up" })).toBe("$& {sales} 7up was first.");
  });
});

it("the output schema bounds the count and the length; the prompt names no placeholder that doesn't exist", () => {
  const ok = (sentences: unknown) => ReportCommentOutput.zod.safeParse({ sentences }).success;
  expect([ok(["a."]), ok([]), ok(["a.", "b.", "c.", "d."]), ok(["x".repeat(161)]), ok("a.")]).toEqual([true, false, false, false, false]);
  const named = [...PROMPTS[REPORT_COMMENT_PROMPT]!.system.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]);
  expect(named.length).toBeGreaterThan(5);
  expect(named.filter((n) => !(COMMENT_PLACEHOLDERS as readonly string[]).includes(n!))).toEqual([]);
  // The prompt's own example sentences must pass the check it describes.
  const all = new Set<string>(COMMENT_PLACEHOLDERS);
  const examples = [...PROMPTS[REPORT_COMMENT_PROMPT]!.system.split("Two examples")[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  expect(examples).toHaveLength(4);
  expect(examples.map((e) => commentFault(e, all))).toEqual([null, null, null, null]);
});
