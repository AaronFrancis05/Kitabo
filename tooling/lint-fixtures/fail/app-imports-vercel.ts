// @lint-path: apps/api/src/app.ts
// @expect: no-restricted-imports
import { waitUntil } from "@vercel/functions";
export const x = waitUntil;
