// `pnpm ai:prompts`: compiles packages/ai/prompts/<purpose>/v<N>.md into src/prompts.generated.ts (D6).
// `--check` exits 1 if the generated file is stale, without writing.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePromptFile, renderGenerated, type CompiledPrompt } from "../src/prompts.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const GENERATED_PATH = join(root, "src", "prompts.generated.ts");

/** Reads every prompt file under packages/ai/prompts and returns the generated module text. */
export function compilePrompts(): string {
  const promptsDir = join(root, "prompts");
  const prompts: CompiledPrompt[] = [];
  for (const purpose of readdirSync(promptsDir, { withFileTypes: true })) {
    if (!purpose.isDirectory()) continue;
    for (const file of readdirSync(join(promptsDir, purpose.name))) {
      if (!file.endsWith(".md")) continue;
      const raw = readFileSync(join(promptsDir, purpose.name, file), "utf8");
      prompts.push(parsePromptFile(`prompts/${purpose.name}/${file}`, raw));
    }
  }
  return renderGenerated(prompts);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const next = compilePrompts();
  const current = readFileSync(GENERATED_PATH, { encoding: "utf8", flag: "a+" }).replace(/\r\n/g, "\n");
  if (process.argv.includes("--check")) {
    if (current !== next) {
      console.error("prompts.generated.ts is stale: run pnpm ai:prompts");
      process.exit(1);
    }
  } else if (current !== next) {
    writeFileSync(GENERATED_PATH, next);
    console.log("wrote src/prompts.generated.ts");
  } else {
    console.log("src/prompts.generated.ts is up to date");
  }
}
