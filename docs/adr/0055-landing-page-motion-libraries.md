# ADR-0055: The landing page moves with Motion, GSAP, Lenis and Three.js, fetched at the visitor's first move

- **Status:** accepted
- **Date:** 2026-12-26
- **Feature(s):** F03
- **Deciders:** user + Claude session 214

## Context
ADR-0025 allowed CSS and React's `ViewTransition` only, and listed "the landing page looks flat" as a reason to look again. After seeing F03 built, the user asked for smooth motion while the page loads and scrolls, a zoom on the photos, and "the best libraries possible". Shown the sizes, they chose all four libraries over the recommended two (Motion and Lenis).

Constraints: owners on cheap phones and paid data; Lighthouse mobile ≥ 90; a CSP without inline styles; the page must be complete without JavaScript (F03).

Sizes, gzipped, measured alone on 2026-12-26 with esbuild: Motion's small `animate` with `inView` and `scroll` 7.6 KB, Lenis 7.1 KB, GSAP with ScrollTrigger 46.4 KB, the parts of Three.js we use 136.6 KB.

## Decision
**On the landing page only, four libraries may be used, each with one job:**

| Library | Job | Where |
|---|---|---|
| Motion | Headings and texts arrive line by line as they come into view; photos open from one side | everywhere |
| GSAP, with ScrollTrigger and SplitText | Knows when a photo is reached; photos drift and zoom slowly with the scroll; the wide market photo grows from a window to its full width; cuts texts into lines and joins them again | everywhere |
| Lenis | Mouse-wheel scrolling glides | computers with a mouse |
| Three.js | Water ripples follow the mouse over the first photo, never over a face | computers with a mouse, fetched when the mouse first moves over it |

- **The page comes first.** Nothing is fetched until the page has loaded and the visitor first scrolls, touches, moves the mouse or presses a key; then the parts start one after another. Starting them at `load` took Lighthouse mobile from 97 to 84 (blocking time 490–840 ms, 2026-12-26). The first screen's own entrance is CSS, because no library can be there in time; on a phone only its words move, because zooming a photo that fills the screen cost 4 points.
- **Nothing depends on it.** The HTML is complete and visible. With reduced motion or data saving on, nothing is fetched at all.
- **Everything else in ADR-0025 stands:** the dashboard uses no animation library, a number opening to its proof stays the signature move, and money never counts up or rolls.
- **Times** the tokens lack (`--enter`, `--reveal`, `--open`, `--step`) and curves (`--ease-glide`, `--ease-open`) live in `landing.module.css` and nowhere else, until they are added to Figma's `Motion` collection.

## Options considered
| Option | For | Against |
|---|---|---|
| All four (chosen by the user) | The richest page; each library does what it is best at | About 54 KB more on a phone and 200 KB on a computer; four libraries to keep up to date |
| Motion + Lenis (recommended) | About 15 KB; Motion can link to scrolling too | No ripple on the photos |
| CSS only (ADR-0025) | Nothing to download | The user found it flat |

## Consequences
- Good: the page feels alive, and its first load is as light as before.
- Bad / accepted risks: a phone downloads about 54 KB it doesn't strictly need. GSAP's licence is its own, not MIT: free for commercial sites, forbidden only in tools that compete with Webflow's animation builder (V261).
- What would make us revisit this: Lighthouse mobile under 90, stutter on a real cheap phone, or a visitor who finds the scrolling odd.

This replaces, for `/` only, ADR-0025's "no animation library" and "CSS only" for the landing page.

## Verification
- `budget.spec.ts`: what `/` runs before the visitor's first move stays within 5 KB of an empty page; everything it ever fetches is capped for a phone and for a computer.
- `landing.spec.ts`: with reduced motion or data saving nothing is fetched; every text ends fully visible; the CSP blocks nothing.
- ESLint: only `apps/web/src/landing/motion/` may import the four libraries.
- `node scripts/lighthouse.mjs /` ≥ 90.
