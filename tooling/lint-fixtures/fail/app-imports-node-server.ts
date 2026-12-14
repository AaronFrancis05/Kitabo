// @lint-path: apps/api/src/routes/health.ts
// @expect: no-restricted-imports
import { serve } from "@hono/node-server";
export const x = serve;
