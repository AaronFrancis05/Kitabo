# ADR-0011: Receipt photos are sized to Claude's high-resolution limits, not to 1,200 px

- **Status:** accepted (Gate A, 2026-12-14). This is proposal **P1** in [ai-pipeline.md](../architecture/ai-pipeline.md) §12. The B14 eval may replace it (see Decision 5).
- **Date:** 2026-12-12
- **Feature(s):** B14 (image extractor); B20 calls it; F07 shows the crop
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- [BUILD_PLAN](../BUILD_PLAN.md) §5 says "images shrunk to at most 1,200 px with `sharp`".
- Facts ([facts.md](../facts.md) → Verified facts):
  - an image costs ⌈w/28⌉ × ⌈h/28⌉ visual tokens;
  - the high-resolution tier allows up to 2,576 px on the long edge **and** 4,784 tokens;
  - accuracy falls on images under 200 px;
  - `transformations: { oversized_image: "error" }` turns a silent server-side resize into a 400;
  - for coordinates, ask the model for absolute pixels on the image as sent;
  - Haiku 5.5 input costs USD 0.10 and Sonnet 5.5 USD 2 per million tokens.
- Computed locally with `node -e` (session 4):

| Photo | Fit to the tier | Fit to 1,200 px |
|---|---|---|
| 3,000 × 4,000 (phone photo, 3:4) | about 1,653 × 2,205, 4,740 tokens | 900 × 1,200, 1,419 tokens |
| 1,080 × 3,240 (tall till slip, 1:3) | 858 × 2,576, 2,852 tokens | **400** × 1,200, 645 tokens |
| 800 × 600 (small) | unchanged, 638 tokens | unchanged |

- The pipeline asks for a clearer photo when the short edge is under 600 px (ai-pipeline.md §4.1). A 1:3 slip squeezed to 1,200 px is 400 px wide, **below our own floor**.
- Cost of full size: 3,321 more tokens per 3:4 receipt. At the A5 volume (60 receipts a month, 10% retried on Sonnet) that is about **USD 0.02 more on Haiku plus 0.04 on the Sonnet retries: about USD 0.06 per shop-month**. Against the USD 0.50 budget target, that is affordable.

## Decision
1. **Size:** after EXIF rotation, `sharp` scales the image to the largest size that fits **both** limits: long edge ≤ 2,576 px **and** ⌈w/28⌉ × ⌈h/28⌉ ≤ 4,784. It **never upscales**. B14 writes the function and its tests; we don't just cap the long edge.
2. **No silent resize:** every image block carries `transformations: { oversized_image: "error" }`. A sizing bug becomes a 400 instead of shifted bounding boxes.
3. **Too small:** if the short edge is under 600 px before sizing, reply "Can you send a clearer photo?" without calling the model.
4. **Coordinates:** the model returns absolute pixels on the image as sent. Code clamps them and divides by width and height to store the normalised `{bbox}` locator. The sized JPEG is kept as the proof image, so the crop the owner sees matches what the model saw.
5. **The eval decides in the end:** B14 runs the receipt set at full tier size and at 1,200 px. If 1,200 px scores the same on amount and date accuracy (within 1 percentage point), a new ADR switches to it and supersedes this one.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Fit to the high-resolution tier, error on oversize (chosen)** | Small print stays legible; tall slips keep their width; coordinates map 1:1 | About USD 0.06 more per shop-month; larger proof files |
| B. 1,200 px long edge (BUILD_PLAN) | Cheapest | Tall slips fall to 400 px wide, below our own 600 px floor; less detail on small print |
| C. Send the original photo | No resize code | A 3,000 × 4,000 photo exceeds the tier, so it is either resized by the server (boxes shift) or rejected with `"error"`; bigger uploads |
| D. Crop to the receipt first (edge detection), then size | Most pixels on the text | Another image-processing step that can fail; worth trying only if B14 accuracy is poor |

## Consequences
- **Good:**
  - The model sees as much of the receipt as the API accepts.
  - Bounding boxes are exact, because the model sees the same image that is stored.
- **Bad / accepted risks:**
  - A slightly higher cost per receipt.
  - BUILD_PLAN §5 changes if this is approved.
- **Revisit if:** the B14 eval shows 1,200 px is as accurate (Decision 5), or Anthropic changes the tier limits.

## Verification
- **B14 unit tests of the sizing function:**
  - 4,000 × 3,000 and 3,000 × 4,000 → tokens ≤ 4,784 and long edge ≤ 2,576;
  - 1,080 × 3,240 → 858 × 2,576;
  - 800 × 600 → unchanged (no upscale).
- **B14 integration test:** an image one step too large, sent with `"error"`, gets a 400.
- **B14 round-trip test:** a bbox drawn on the sized image lands on the same text in the stored proof image.
- **B14 eval:** the 1,200 px comparison in Decision 5 is run and its numbers saved in memory.md.
