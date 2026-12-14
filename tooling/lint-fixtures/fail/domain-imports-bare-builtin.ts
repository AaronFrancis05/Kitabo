// @lint-path: packages/domain/src/fixture.ts
// @expect: no-restricted-imports
import { readFileSync } from "fs";
export const x = readFileSync;
