// Integration tests for apps/api against local Supabase (B06). Run with `pnpm test:api-db`
// after `pnpm db:start`; kept out of `pnpm test`, which must run without Docker.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/api/test/db/**/*.test.ts", "apps/api/test/system/db/**/*.test.ts"],
    fileParallelism: false,
  },
});
