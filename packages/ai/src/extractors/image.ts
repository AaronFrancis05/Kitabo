// The receipt-image seam (B20 D4). B20 builds the route and this port only; the real extractor
// (`receipt_image_llm`: prompt, output schema, EFRIS FDN, bbox locators, image sizing with sharp,
// evals) is B14, which needs receipt photos (Q11) and must pass the eval gate before any prompt
// ships. Until then `unavailableImageExtractor` is registered: it makes no call and spends nothing,
// and the caller leaves the source `stored` with `waiting_for = 'image_model'`.
import { LLM_IMAGE_MEDIA_TYPES, type LLM, type LLMImageMediaType } from "../llm.ts";
import type { AiDeps } from "../run.ts";

/** Claude's per-image pixel limit (V94). B14 sizes images well below it (ADR-0011). */
export const MAX_IMAGE_EDGE_PX = 8000;
/** Claude's per-image size limit, base64-encoded (V94). */
export const MAX_IMAGE_BASE64_BYTES = 10 * 1024 * 1024;

/** One receipt photo as it will be sent: type and size come from our own sniffer, not Meta (SEC-32). */
export interface ReceiptImage {
  mediaType: LLMImageMediaType;
  /** Base64 without newlines. */
  base64: string;
  width: number;
  height: number;
}

export interface ImageContext {
  businessId: string;
  sourceId: string | null;
  job: string | null;
}

/** Why an image waits instead of being read. */
export type ImageWaitReason =
  /** The configured provider can't take images (Groq, ADR-0016). */
  | "provider_cannot_read_images"
  /** No real extractor is registered yet (B14). */
  | "no_image_extractor";

/**
 * What an image extractor returns. B20 has only the waiting branch; B14 adds the `extracted`
 * branch with its candidates, extractor_version and prompt_version (invariant 5).
 */
export type ImageExtraction = { status: "unavailable"; reason: ImageWaitReason };

export interface ImageExtractor {
  /** `<id>@<version>`, for logs and, once B14 lands, `extractor_version`. */
  readonly id: string;
  /** False for the placeholder: the router doesn't call it and the source waits. */
  readonly ready: boolean;
  extract(image: ReceiptImage, ctx: ImageContext, deps: AiDeps): Promise<ImageExtraction>;
}

/** The B20 placeholder: no model call, no spend, always "waiting". */
export const unavailableImageExtractor: ImageExtractor = {
  id: "image_unavailable@0.0.0",
  ready: false,
  async extract() {
    return { status: "unavailable", reason: "no_image_extractor" };
  },
};

/**
 * The D4 routing rule: null means "read it now"; otherwise the reason it waits. The provider check
 * comes first, so a Groq deployment reports the provider even after B14 registers an extractor.
 */
export function imageWaitReason(llm: Pick<LLM, "capabilities">, extractor: Pick<ImageExtractor, "ready">): ImageWaitReason | null {
  if (!llm.capabilities.imageInput) return "provider_cannot_read_images";
  if (!extractor.ready) return "no_image_extractor";
  return null;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Checks a ReceiptImage against what Claude accepts (V94). Real extractors call this before run(). */
export function assertReceiptImage(image: ReceiptImage): void {
  if (!(LLM_IMAGE_MEDIA_TYPES as readonly string[]).includes(image.mediaType)) throw new RangeError("unsupported image media type");
  if (!BASE64.test(image.base64)) throw new RangeError("image must be base64 without newlines");
  if (image.base64.length > MAX_IMAGE_BASE64_BYTES) throw new RangeError("image is over 10 MB base64 (V94)");
  for (const edge of [image.width, image.height]) {
    if (!Number.isSafeInteger(edge) || edge < 1 || edge > MAX_IMAGE_EDGE_PX) throw new RangeError("image edge must be 1..8000 px (V94)");
  }
}
