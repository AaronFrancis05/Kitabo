// The receipt-image seam (B20 D4): the routing rule, the no-call placeholder and the input check.
// The real extractor and its evals are B14.
import { describe, expect, it } from "vitest";
import type { Caps } from "../src/caps.ts";
import {
  assertReceiptImage, imageWaitReason, MAX_IMAGE_EDGE_PX, unavailableImageExtractor, type ReceiptImage,
} from "../src/extractors/image.ts";
import { FakeLLM } from "../src/fake-llm.ts";
import type { AiDeps } from "../src/run.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const CAPS: Caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };
const IMAGE: ReceiptImage = { mediaType: "image/jpeg", base64: "/9j/4AAQ", width: 1200, height: 1600 };
const CTX = { businessId: "00000000-0000-4000-8000-000000000001", sourceId: null, job: null };

describe("imageWaitReason (D4 routing)", () => {
  const ready = { ready: true };
  const notReady = { ready: false };

  it("waits on Groq, whatever extractor is registered (the provider is checked first)", () => {
    const groq = new FakeLLM([], "groq");
    expect(imageWaitReason(groq, notReady)).toBe("provider_cannot_read_images");
    expect(imageWaitReason(groq, ready)).toBe("provider_cannot_read_images");
  });

  it("waits on Anthropic while only the placeholder is registered", () => {
    expect(imageWaitReason(new FakeLLM([], "anthropic"), unavailableImageExtractor)).toBe("no_image_extractor");
  });

  it("reads the image only when the provider takes images and a real extractor is ready", () => {
    expect(imageWaitReason(new FakeLLM([], "anthropic"), ready)).toBeNull();
  });
});

describe("unavailableImageExtractor", () => {
  it("makes no model call, writes no usage row and says the image waits", async () => {
    for (const provider of ["anthropic", "groq"] as const) {
      const llm = new FakeLLM([], provider); // an empty script throws if complete() is ever called
      const usage = new MemoryUsageStore();
      const deps: AiDeps = { llm, usage, caps: CAPS, log: memoryLog(), now: () => Date.UTC(2026, 11, 17), rand: () => 0.5 };
      await expect(unavailableImageExtractor.extract(IMAGE, CTX, deps)).resolves.toEqual({ status: "unavailable", reason: "no_image_extractor" });
      expect(llm.requests).toHaveLength(0);
      expect(usage.rows).toHaveLength(0);
    }
    expect(unavailableImageExtractor.ready).toBe(false);
  });
});

describe("assertReceiptImage (V94 limits)", () => {
  it("accepts a JPEG, PNG or WebP within the limits", () => {
    for (const mediaType of ["image/jpeg", "image/png", "image/webp"] as const) {
      expect(() => assertReceiptImage({ ...IMAGE, mediaType })).not.toThrow();
    }
    expect(() => assertReceiptImage({ ...IMAGE, width: MAX_IMAGE_EDGE_PX, height: MAX_IMAGE_EDGE_PX })).not.toThrow();
  });

  it("refuses other types, broken base64 and out-of-range edges", () => {
    expect(() => assertReceiptImage({ ...IMAGE, mediaType: "image/gif" as never })).toThrow(/media type/);
    expect(() => assertReceiptImage({ ...IMAGE, base64: "/9j/\n4AAQ" })).toThrow(/base64/);
    expect(() => assertReceiptImage({ ...IMAGE, width: MAX_IMAGE_EDGE_PX + 1 })).toThrow(/edge/);
    expect(() => assertReceiptImage({ ...IMAGE, height: 0 })).toThrow(/edge/);
    expect(() => assertReceiptImage({ ...IMAGE, width: 1.5 })).toThrow(/edge/);
  });
});
