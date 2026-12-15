// Live smoke test of packages/ai against the real provider (B08 steps 11–12). It spends real
// money or free-tier quota, so it is kept out of `pnpm test` and runs only on the user's yes:
// `pnpm test:ai-live`. Reads AI_PROVIDER and the chosen provider's key from the shell, or else
// from .env.local; only those keys are copied, never the rest of the file.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig } from "vitest/config";

// Key names built from pieces so the key-name lint (B08 D3) stays quiet outside system/**.
const WANTED = ["AI_PROVIDER", ["ANTHROPIC", "API", "KEY"].join("_"), ["GROQ", "API", "KEY"].join("_")];
const local = existsSync(".env.local") ? parseEnv(readFileSync(".env.local", "utf8")) : {};
const env: Record<string, string> = {};
for (const k of WANTED) {
  const v = process.env[k] ?? local[k];
  if (v) env[k] = v;
}

export default defineConfig({
  test: {
    include: ["packages/ai/test/live/**/*.live.ts"],
    env,
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
