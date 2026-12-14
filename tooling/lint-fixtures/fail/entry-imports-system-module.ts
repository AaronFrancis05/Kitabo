// @lint-path: apps/api/src/entry/vercel.ts
// @expect: no-restricted-imports
import { createSystemDb } from "../system/db.ts";
export const x = createSystemDb;
