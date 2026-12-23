// `pnpm --filter @kitabo/api admin:grant <user-id>` (B23 D3). Makes an existing member a Kitabo admin:
// app_metadata.role = "admin", written with the secret key, plus one audit_log row per business the
// user belongs to. The user then enrols TOTP; admin routes need aal2 (requireAdmin). Reads
// .env.local through the package script; prints only the outcome, never a key.
import { EnvError, loadEnv } from "../env.ts";
import { adminGrant } from "../system/index.ts";

const userId = process.argv[2] ?? "";
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId)) {
  console.error("usage: admin:grant <auth-user-uuid>");
  process.exit(2);
}
try {
  const outcome = await adminGrant({ env: loadEnv(process.env), source: process.env, userId });
  console.log(`admin:grant ${outcome}`);
} catch (err) {
  // The name and code only: an Auth or database message can carry data (SEC-14).
  const e = err as { name?: unknown; op?: unknown; code?: unknown };
  console.error(err instanceof EnvError ? err.message : `admin:grant failed: ${String(e.name)} ${String(e.op ?? "-")} ${String(e.code ?? "-")}`);
  process.exit(1);
}
