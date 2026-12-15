import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compilePrompts, GENERATED_PATH } from "../scripts/compile-prompts.ts";
import { PROMPTS } from "../src/prompts.generated.ts";
import { parsePromptFile, PromptFileError, VOLATILE } from "../src/prompts.ts";

const FM = (lines: string[], body = "Do the task.") => `---\n${lines.join("\n")}\n---\n${body}\n`;
const GOOD = ["id: receipt@2", "schema: receipt_lines@1", "max_tokens: 4096", "changelog: first"];

describe("prompts.generated.ts", () => {
  it("is up to date with prompts/** (run pnpm ai:prompts)", () => {
    const onDisk = readFileSync(GENERATED_PATH, "utf8").replace(/\r\n/g, "\n");
    expect(onDisk).toBe(compilePrompts());
  });

  it("holds no dates or placeholders in any system prompt, so every tenant shares one cache entry (ADR-0012)", () => {
    expect(Object.keys(PROMPTS).length).toBeGreaterThan(0);
    for (const p of Object.values(PROMPTS)) {
      for (const v of VOLATILE) expect(v.re.test(p.system), `${p.id} contains ${v.name}`).toBe(false);
    }
  });

  it("keys every prompt by its id", () => {
    for (const [key, p] of Object.entries(PROMPTS)) expect(key).toBe(p.id);
  });
});

describe("parsePromptFile", () => {
  it("parses a good file, CRLF included", () => {
    const p = parsePromptFile("packages/ai/prompts/receipt/v2.md", FM(GOOD).replace(/\n/g, "\r\n"));
    expect(p).toEqual({
      id: "receipt@2", purpose: "receipt", version: 2, schema: "receipt_lines@1", maxTokens: 4096,
      changelog: "first", system: "Do the task.",
    });
  });

  it.each([
    ["a bad path", "prompts/receipt/2.md", FM(GOOD)],
    ["no front matter", "prompts/receipt/v2.md", "Do the task."],
    ["an unclosed front matter", "prompts/receipt/v2.md", `---\n${GOOD.join("\n")}\nDo it`],
    ["an unknown key", "prompts/receipt/v2.md", FM([...GOOD, "model: x"])],
    ["a duplicate key", "prompts/receipt/v2.md", FM([...GOOD, "changelog: again"])],
    ["a missing key", "prompts/receipt/v2.md", FM(GOOD.slice(1))],
    ["an id that does not match the path", "prompts/receipt/v3.md", FM(GOOD)],
    ["a bad schema id", "prompts/receipt/v2.md", FM(GOOD.map((l) => (l.startsWith("schema") ? "schema: Receipt" : l)))],
    ["a bad max_tokens", "prompts/receipt/v2.md", FM(GOOD.map((l) => (l.startsWith("max_tokens") ? "max_tokens: 9000" : l)))],
    ["a YAML-ish line", "prompts/receipt/v2.md", FM([...GOOD, "  - nested"])],
    ["an empty body", "prompts/receipt/v2.md", FM(GOOD, "")],
    ["a date in the system prompt", "prompts/receipt/v2.md", FM(GOOD, "Today is 2026-12-15.")],
    ["a placeholder in the system prompt", "prompts/receipt/v2.md", FM(GOOD, "Shop: {{name}}")],
  ])("rejects %s", (_name, path, raw) => {
    expect(() => parsePromptFile(path, raw)).toThrow(PromptFileError);
  });
});
