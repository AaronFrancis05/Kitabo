// @lint-path: apps/api/src/app.ts
// @expect: no-restricted-imports
import { buildInternalRoutes } from "./system/index.ts";
export const x = buildInternalRoutes;
