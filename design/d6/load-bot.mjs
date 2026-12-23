// Loads the bot's own wording (reviews, summary, Connect, sign-up and password replies) so mock-ups can't promise words it doesn't use.
// This worktree has no node_modules. @kitabo/* always means THIS checkout's source; third-party packages may
// come from the nearest parent checkout that has them installed. Read-only: nothing is installed or written.
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const installs = [];
for (let d = root; ; d = dirname(d)) {
  if (existsSync(join(d, "node_modules", ".pnpm"))) installs.push(d);
  if (dirname(d) === d) break;
}
const isBare = (s) => !/^(\.|\/|node:|file:|data:)/.test(s);
const parents = installs.flatMap((d) => ["packages/ai", "apps/api", "packages/country-packs", "packages/contracts"].map((p) => pathToFileURL(join(d, p, "package.json")).href));

registerHooks({
  resolve(specifier, context, next) {
    const own = /^@kitabo\/([a-z-]+)(\/.+)?$/.exec(specifier);
    if (own) {
      const dir = join(root, "packages", own[1]);
      const { exports, main } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      const hit = typeof exports === "string" ? exports : exports?.["." + (own[2] ?? "")] ?? main;
      const file = typeof hit === "string" ? hit : hit?.default ?? hit?.import;
      if (!file) throw new Error(`load-bot: ${specifier} has no export`);
      return next(pathToFileURL(join(dir, file)).href, context);
    }
    try { return next(specifier, context); } catch (e) {
      if (!isBare(specifier)) throw e;
      for (const parentURL of parents) { try { return next(specifier, { ...context, parentURL }); } catch { /* try the next one */ } }
      throw e;
    }
  },
});

export const bot = { ...(await import("../../apps/api/src/system/books/review.ts")), summaryText: (await import("../../apps/api/src/system/books/summary.ts")).summaryText };
export const connect = await import("../../apps/api/src/system/whatsapp/connect/code.ts");
export const { signupReply } = await import("../../apps/api/src/system/whatsapp/onboarding/strings.ts");
export const { PASSWORD_COPY } = await import("../../apps/api/src/system/books/password.ts");
export const { validateCategoryPack } = await import("../../packages/ai/src/categorise/pack.ts");
