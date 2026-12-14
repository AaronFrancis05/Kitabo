import { expect, it } from "vitest";
import { DOMAIN_PACKAGE } from "../src/index.ts";

it("exports its package name", () => {
  expect(DOMAIN_PACKAGE).toBe("@kitabo/domain");
});
