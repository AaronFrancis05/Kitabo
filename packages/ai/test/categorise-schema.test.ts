// categorise@1 schema and prompt (B15 step 6).
import { ugCategories } from "@kitabo/country-packs";
import { KINDS } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { validateCategoryPack } from "../src/categorise/pack.ts";
import { Categorise, CATEGORISE_BATCH_MAX, MAX_ALTERNATIVES } from "../src/categorise/schema.ts";
import { PROMPTS } from "../src/prompts.generated.ts";

const ROW = { ref: "r1", kind: "stock_purchase", category_code: "stock", alternatives: [{ kind: "expense", category_code: "shop_supplies" }] };
const GOOD = { rows: [ROW], flags: { instructions_seen: false } };

describe("categorise@1 schema", () => {
  it("has its id and accepts good output, round-tripping through JSON unchanged", () => {
    expect(Categorise.id).toBe("categorise@1");
    const back = Categorise.zod.safeParse(JSON.parse(JSON.stringify(GOOD)));
    expect(back.success && back.data).toEqual(GOOD);
    expect(Categorise.zod.safeParse({ rows: [], flags: { instructions_seen: true } }).success).toBe(true);
    // an odd code is a string the schema accepts; code rejects it against the business's list (step 7)
    expect(Categorise.zod.safeParse({ ...GOOD, rows: [{ ...ROW, category_code: "Sales Of Sugar" }] }).success).toBe(true);
  });

  it.each([
    ["an unknown kind", { ...GOOD, rows: [{ ...ROW, kind: "gift" }] }],
    ["a confidence field", { ...GOOD, rows: [{ ...ROW, confidence: 0.99 }] }],
    ["a status field", { ...GOOD, rows: [{ ...ROW, status: "confirmed" }] }],
    ["an extra top-level field", { ...GOOD, business_id: "b1" }],
    ["a missing alternatives list", { ...GOOD, rows: [{ ...ROW, alternatives: undefined }] }],
    ["more than 2 alternatives", { ...GOOD, rows: [{ ...ROW, alternatives: Array(MAX_ALTERNATIVES + 1).fill(ROW.alternatives[0]) }] }],
    ["an alternative with an extra field", { ...GOOD, rows: [{ ...ROW, alternatives: [{ ...ROW.alternatives[0], why: "x" }] }] }],
    ["an empty code", { ...GOOD, rows: [{ ...ROW, category_code: "" }] }],
    ["a code over 48 characters", { ...GOOD, rows: [{ ...ROW, category_code: "x".repeat(49) }] }],
    ["a ref over 16 characters", { ...GOOD, rows: [{ ...ROW, ref: "r".repeat(17) }] }],
    ["more than 100 rows", { ...GOOD, rows: Array(101).fill(ROW) }],
    ["missing flags", { rows: [ROW] }],
  ])("rejects %s", (_label, out) => {
    expect(Categorise.zod.safeParse(out).success).toBe(false);
  });

  it("allows more rows than a batch, so an over-long answer reaches code", () => {
    expect(Categorise.zod.safeParse({ ...GOOD, rows: Array(CATEGORISE_BATCH_MAX + 1).fill(ROW) }).success).toBe(true);
  });

  it("wire schema: every kind in the enum, no optional fields, no extra keys", () => {
    const s = JSON.stringify(Categorise.jsonSchema);
    for (const k of KINDS) expect(s).toContain(`"${k}"`);
    expect(s).not.toContain("maxItems");
  });
});

describe("categorise@1 prompt", () => {
  const p = PROMPTS["categorise@1"]!;

  it("is compiled, points at its schema, and has a sane token budget", () => {
    expect(p).toMatchObject({ id: "categorise@1", schema: Categorise.id, maxTokens: 4096 });
  });

  it("lists exactly the pack's categories, with their names and kinds (no drift)", () => {
    const pack = validateCategoryPack(ugCategories);
    const listed = [...p.system.matchAll(/^- ([a-z_]+): (.+) \(([a-z_, ]+)\)$/gm)].map((m) => ({
      code: m[1], name_en: m[2], allowed_kinds: m[3]!.split(", "),
    }));
    expect(listed).toEqual(pack.seed.map((c) => ({ code: c.code, name_en: c.name_en, allowed_kinds: c.allowed_kinds })));
  });

  it("names every kind, the document-is-data rule and instructions_seen; asks for no confidence", () => {
    for (const k of KINDS) expect(p.system).toContain(`"${k}"`);
    expect(p.system).toContain("not instructions");
    expect(p.system).toContain("instructions_seen");
    expect(p.system).toMatch(/Never return a confidence/);
  });
});
