// The upload path's replies: length (product rule) and what Q110's reply may say.
import { describe, expect, it } from "vitest";
import { startSetText, UPLOAD_COPY } from "../../../src/system/books/ingest.ts";

describe("upload replies", () => {
  it("each stays under 600 characters", () => {
    for (const text of [...Object.values(UPLOAD_COPY), startSetText("airtel_money", "2026-11-02"), startSetText(null, "2026-11-02")]) {
      expect(text.length).toBeLessThan(600);
    }
  });

  it("names the wallet and the day, never an amount", () => {
    expect(startSetText("airtel_money", "2026-11-02")).toBe(
      "I already have this file, so I haven't added its payments again. But I now know your Airtel starting balance, from 2 Nov 2026. Your reports will use it.");
    expect(startSetText("mtn_momo", "2026-11-02")).toContain("your MTN starting balance");
    expect(startSetText(null, "2026-11-02")).toContain("your wallet's starting balance");
    expect(startSetText("airtel_money", "2026-11-02")).not.toMatch(/UGX|\d{4,}(?<!2026)/);
  });
});
