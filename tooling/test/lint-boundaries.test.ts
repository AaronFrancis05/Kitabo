import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..");
const fixtures = join(root, "tooling", "lint-fixtures");
const eslint = new ESLint({ cwd: root });

function header(source: string, key: string): string | undefined {
  return new RegExp(`^// @${key}: (.+)$`, "m").exec(source)?.[1]?.trim();
}

async function lint(file: string) {
  const source = readFileSync(file, "utf8");
  const lintPath = header(source, "lint-path");
  if (!lintPath) throw new Error(`${file} has no @lint-path header`);
  const [result] = await eslint.lintText(source, { filePath: join(root, lintPath) });
  return { source, messages: result?.messages ?? [] };
}

// Loading the config and typescript-eslint cold takes several seconds.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(root, "apps/api/src/app.ts"));
}, 60_000);

const list = (dir: string) => readdirSync(join(fixtures, dir)).filter((f) => f.endsWith(".ts"));

describe("import boundaries: files that must fail lint", () => {
  it.each(list("fail"))("%s", async (name) => {
    const { source, messages } = await lint(join(fixtures, "fail", name));
    const expected = header(source, "expect");
    expect(messages.filter((m) => m.severity === 2 && m.ruleId === expected).length).toBeGreaterThanOrEqual(1);
  });
});

describe("import boundaries: files that must pass lint", () => {
  it.each(list("pass"))("%s", async (name) => {
    const { messages } = await lint(join(fixtures, "pass", name));
    expect(messages.filter((m) => m.severity === 2)).toEqual([]);
  });
});
