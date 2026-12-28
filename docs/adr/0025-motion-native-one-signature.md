# ADR-0025: Native motion with one signature move: a number opens into its proof

- **Status:** accepted; for the landing page only, "no animation library" and "CSS only" are replaced by [ADR-0055](0055-landing-page-motion-libraries.md) (2026-12-26)
- **Date:** 2026-12-22
- **Feature(s):** D5–D7, D-review, F01–F16
- **Deciders:** user + Claude session 99

## Context
The s99 design audit found no motion decision anywhere: no tokens, no reduced-motion rule and no owner. The installed design skills disagree. `gsap-react` recommends GSAP for React, `production-frontend-design` offers a ladder that ends in Three.js, and `design-taste-frontend` fails a landing page on which fewer than 8 elements move.

Constraints: owners on low-end Android phones over paid data; Lighthouse mobile ≥ 90 and about 150 KB of gzipped JS per dashboard route (design.md); PRODUCT.md principle 1, "show the proof, not a promise".

Facts: React 19.3.1, already installed, exports `ViewTransition`, and Next 16.5.3 needs no configuration for it. Browser Back never plays these animations (V132).

## Decision
Motion is built with CSS and React's `ViewTransition`, with no animation library. There is **one signature move: tap a number and it opens into its proof**. Everything else is quick feedback.

- **Tokens:** the Figma collection `Motion` (`duration/press` 120, `state` 200, `open` 320, `close` 220, `spin` 900 ms; `ease/out`, `ease/move`). F01 exports them with the other tokens.
- **What moves, when, and what reduced motion does instead:** the table in [DESIGN.md](../../DESIGN.md), section Motion.
- **Money never counts up or rolls.** A half-counted figure is a wrong number, and this product sells right ones.
- **Landing page:** one scene of its own, showing the same idea (a statement line becomes a line in the books and opens to its proof). It uses CSS only and is complete without motion.

## Options considered
| Option | For | Against |
|---|---|---|
| Native, one signature (chosen, user) | No new dependency; the motion shows the product's main claim | Browser Back closes the proof with no animation; older browsers show none |
| Native app, GSAP on the landing page | More spectacle | A new dependency and more JS against the 3G budget; a second motion style |
| Almost no motion | Lightest | The proof opens like any other sheet, so the main claim goes unshown |

## Consequences
- Good: one motion language across the product; nothing to download for it; every animation has a reason written down.
- Bad / accepted risks: closing the proof with Back is instant (V132). The landing page will fail or warn on design-taste-frontend's `still-page` check, so F03 runs it with `--allow still-page` and says so.
- What would make us revisit this: the opening move stutters on a real low-end phone in F07, or D-review finds the landing page flat.

## Verification
- D5: each moving part's description names its tokens and its reduced-motion behaviour (step 13 audit).
- F07: the opening move is recorded on a throttled mid-range Android profile, with reduced motion on and off, by keyboard, and closed with Back.
- F01–F16: no animation library in `apps/web/package.json`; every duration and easing comes from a token.
