import { defineConfig } from "vitest/config";

export default defineConfig({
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
