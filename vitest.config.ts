import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next itself answers this import; outside Next it is an empty file.
  resolve: { alias: { "server-only": join(import.meta.dirname, "apps/web/node_modules/next/dist/compiled/server-only/empty.js") } },
  test: {
    include: [
      "apps/*/test/**/*.test.ts",
      "packages/*/test/**/*.test.{ts,tsx}",
      "scripts/test/**/*.test.ts",
      "tooling/test/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/.next/**", "apps/api/test/db/**", "apps/api/test/system/db/**"], // db tests: pnpm test:api-db
  },
});
