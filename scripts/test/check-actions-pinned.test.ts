import { describe, expect, it } from "vitest";
import { findUnpinned } from "../check-actions-pinned.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("check-actions-pinned (SEC-44)", () => {
  it("accepts full SHAs, local actions and digest-pinned docker images", () => {
    const yml = [
      `      - uses: actions/checkout@${SHA} # v6.0.0`,
      `        uses: owner/repo/sub/path@${SHA}`,
      "      - uses: ./.github/actions/setup",
      `      - uses: docker://alpine@sha256:${"a".repeat(64)}`,
    ].join("\n");
    expect(findUnpinned(yml)).toEqual([]);
  });

  it("rejects tags, branches, short SHAs and tag-only docker images", () => {
    const yml = [
      "      - uses: actions/checkout@v6",
      "      - uses: actions/setup-node@main",
      `      - uses: "pnpm/action-setup@${SHA.slice(0, 7)}"`,
      "      - uses: docker://alpine:3",
    ].join("\n");
    expect(findUnpinned(yml).map((u) => u.line)).toEqual([1, 2, 3, 4]);
  });
});
