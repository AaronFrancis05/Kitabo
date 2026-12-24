// `pnpm --filter @kitabo/api wa:template submit|check` (B24 step 8). `submit` sends the templates in
// packages/country-packs/ug/whatsapp-templates.json to Meta for review; `check` prints the status, the
// category and any difference, and exits 1 unless all are approved and identical. Reads .env.local
// through the package script; prints no key.
import { EnvError } from "../env.ts";
import { waTemplate } from "../system/index.ts";

const action = process.argv[2];
if (action !== "submit" && action !== "check") {
  console.error("usage: wa:template submit|check");
  process.exit(2);
}
try {
  const { ok, lines } = await waTemplate({ source: process.env, action });
  for (const line of lines) console.log(line);
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  const e = err as Error;
  console.error(err instanceof EnvError || e.name === "TemplateAdminError" ? `wa:template: ${e.message}` : `wa:template failed: ${e.name}`);
  process.exitCode = 1;
}
