// The message helpers the books share (B20–B22). B19's typed answers and shop names are retired (B23).
import { describe, expect, it } from "vitest";
import { fold, MEDIA_TYPES } from "../../../../src/system/whatsapp/onboarding/input.ts";

describe("fold", () => {
  it("folds case, punctuation, spacing and full-width letters", () => {
    expect(fold("  No,   THANKS!! ")).toBe("no thanks");
    expect(fold("ＭＴＮ")).toBe("mtn");
    expect(fold("?!")).toBe("");
  });
});

describe("MEDIA_TYPES", () => {
  it("names every type that carries a file, and no other", () => {
    expect([...MEDIA_TYPES].sort()).toEqual(["audio", "document", "image", "sticker", "video"]);
  });
});
