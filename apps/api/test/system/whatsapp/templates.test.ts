// B24 step 3 · the template data against Meta's limits (V202, V204, V206, V210) and our 600-character rule.
import { ugWhatsAppTemplates } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { createRequest, RemoteTemplate, renderTemplate, templateDiff, templateMessage, validateTemplates } from "../../../src/system/whatsapp/templates.ts";

type Raw = { checked: string; source: string; templates: Record<string, unknown>[] };
const raw = ugWhatsAppTemplates as Raw;
const weekly = validateTemplates(raw).get("weekly_summary_v1")!;
/** The pack with one field of the weekly template changed. */
const changed = (patch: Record<string, unknown>) => ({ ...raw, templates: [{ ...raw.templates[0], ...patch }] });
const examples = Object.fromEntries(weekly.params.map((p) => [p.name, p.example]));

describe("ug/whatsapp-templates.json", () => {
  it("is valid, and the filled example is the text the user approved (D15)", () => {
    expect(renderTemplate(weekly, templateMessage(weekly, examples))).toBe(
      "Your week, 14 Dec to 20 Dec\nYou earned UGX 652,000\nMoney in: UGX 1,120,500\nMoney out: UGX 468,500\n" +
      "3 items still need your answer (UGX 143,000)\n" +
      "This counts only what you sent and answered. Loans, your own money and transfers are left out.\n" +
      "Reply STOP to end this Monday summary.");
    expect(weekly.buttons).toEqual(["Answer now"]);
    expect(weekly.message_send_ttl_seconds).toBe(43_200);
  });
  it("stays under 600 characters with every value at its longest", () => {
    const full = templateMessage(weekly, Object.fromEntries(weekly.params.map((p) => [p.name, "x".repeat(p.max_chars)])));
    expect([...renderTemplate(weekly, full)].length).toBeLessThan(600);
  });
});

describe("validateTemplates refuses", () => {
  const body = weekly.body;
  it.each<[string, Record<string, unknown>]>([
    ["a body over 1,024 characters", { body: body + "x".repeat(1024) }],
    ["a body that starts with a parameter", { body: body.replace("Your week, ", "") }],
    ["a body that ends with a parameter", { body: `${body.replace("Money in: {{in}}\n", "")} {{in}}` }],
    ["a parameter nobody declared", { body: body.replace("{{in}}", "{{inn}}") }],
    ["a declared parameter the body doesn't use", { body: body.replace("{{in}}", "") }],
    ["a parameter used twice", { body: body.replace("Money", "{{in}} Money") }],
    ["stray braces", { body: body.replace("Money", "{Money") }],
    ["a footer over 60 characters", { footer: "x".repeat(61) }],
    ["a parameter in the footer", { footer: "Stop {{week}} now" }],
    ["a label over 40 characters", { buttons: ["x".repeat(41)] }],
    ["two buttons with one label", { buttons: ["A", "A"] }],
    ["a missing example", { params: weekly.params.map((p) => (p.name === "in" ? { name: "in", max_chars: 40 } : p)) }],
    ["an example with a line break", { params: weekly.params.map((p) => (p.name === "in" ? { ...p, example: "UGX\n1" } : p)) }],
    ["an example longer than its limit", { params: weekly.params.map((p) => (p.name === "in" ? { ...p, max_chars: 3 } : p)) }],
    ["a filled text that could pass 600 characters", { params: weekly.params.map((p) => ({ ...p, max_chars: 90 })) }],
    ["another category", { category: "marketing" }],
    ["a time to live over 12 hours", { message_send_ttl_seconds: 43_201 }],
    ["an unknown field", { header: "Hi" }],
  ])("%s", (_name, patch) => expect(() => validateTemplates(changed(patch))).toThrow());
  it("two templates with one name", () => {
    expect(() => validateTemplates({ ...raw, templates: [raw.templates[0], raw.templates[0]] })).toThrow("twice");
  });
});

describe("templateMessage", () => {
  it.each<[string, Record<string, string | undefined>]>([
    ["missing", { in: undefined }], ["blank", { in: "  " }], ["too long", { in: "SECRET" + "9".repeat(40) }], ["unknown", { shop: "SECRET" }],
  ])("refuses a %s value without repeating it", (_name, patch) => {
    let message = "";
    try { templateMessage(weekly, { ...examples, ...patch } as Record<string, string>); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/^template weekly_summary_v1: /);
    expect(message).not.toContain("SECRET");
  });
});

describe("Meta's copy", () => {
  const up = (v: unknown): unknown => JSON.parse(JSON.stringify(v), (k, x) => (["type", "category", "parameter_format"].includes(k) ? String(x).toUpperCase() : x));
  const remote = (patch: Record<string, unknown> = {}) => RemoteTemplate.parse({ ...(up(createRequest(weekly)) as object), status: "APPROVED", id: "1", ...patch });

  it("the create request has the documented shape (V210)", () => {
    expect(createRequest(weekly)).toEqual({
      name: "weekly_summary_v1", language: "en", category: "utility", parameter_format: "named", message_send_ttl_seconds: 43_200,
      components: [
        { type: "body", text: weekly.body, example: { body_text_named_params: weekly.params.map((p) => ({ param_name: p.name, example: p.example })) } },
        { type: "footer", text: "Reply STOP to end this Monday summary." },
        { type: "buttons", buttons: [{ type: "quick_reply", text: "Answer now" }] },
      ],
    });
  });
  it("matches when Meta answers in uppercase, and names each difference", () => {
    expect(templateDiff(weekly, remote())).toEqual([]);
    expect(templateDiff(weekly, remote({ category: "MARKETING" }))).toEqual(["category"]);
    expect(templateDiff(weekly, remote({ message_send_ttl_seconds: undefined }))).toEqual(["message_send_ttl_seconds"]);
    expect(templateDiff(weekly, remote({ components: [{ type: "HEADER", text: "Hi" }, { type: "BODY", text: "Other" }] })))
      .toEqual(["body", "footer", "buttons", "extra component"]);
  });
});
