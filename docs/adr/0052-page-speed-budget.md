# ADR-0052: 20 KB of our own JavaScript per page, and Lighthouse decides

- **Status:** accepted
- **Date:** 2026-12-24
- **Feature(s):** F02 (F03–F16)
- **Deciders:** user + Claude session 206; written down in session 207

## Context
Design rules allowed about 150 KB of gzipped JavaScript per dashboard page. An empty page of ours already downloads 140.6 KB (V234): React DOM is 72 KB of it and Next's router 47 KB, and we found no supported setting that removes either (V236). That left about 9 KB for a screen, which must hold the menu, sheets, toasts, filters and forms.

Bytes alone don't protect the reader either. `/` and `/preview` load the same JavaScript, but score 94 and 83–86 in Lighthouse, because `/preview` is long (V236). One careless import breaks any budget: `zod`, as we import it, is 93 KB in a browser (V237).

## Decision
1. **At most 20 KB, gzipped, of our own JavaScript per dashboard page on first load.** It is the page's JavaScript minus an empty page's (`/preview/empty`). A browser test fails above it. The shell and overlays of F02 may use at most 10 KB of the 20.
2. **Lighthouse mobile ≥ 90 is the real bar:** the median of 3 runs, on the page with a busy shop's data, before a screen is closed. It doesn't run in CI, where timings vary too much.
3. **The framework's share is recorded, not capped.** An upgrade that adds more than 5 KB fails the same test, so someone looks at it.
4. **Code needed only after a tap loads on that tap** (the sign-in client, a chart's tooltip) and doesn't count towards the first load.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. 20 KB of our own, plus Lighthouse ≥ 90** (chosen by the user) | Limits what we control, and catches a page that is slow for other reasons | The total goes to about 160 KB |
| B. Keep 150 KB in all | No document changes | 9 KB for everything a screen does; any Next upgrade could break it |
| C. Leave Next for something lighter | Saves up to about 100 KB | Redoes F01's CSP and fonts, and ADR-0025's motion is built on React's `ViewTransition` |

## Consequences
- Good: a heavy import fails a test on the day it is added, and the speed bar is about what the reader feels.
- Bad / accepted risks: 20 KB is a judgement, not a measured limit. It comes from the 60 to 125 ms of blocking time that `/` has left before it falls below 90 (V236, V239). All figures so far are from one laptop.
- What would make us revisit this: a screen under 20 KB that misses 90 because of its JavaScript; a screen that needs more than 20 KB and still scores 90; a measurement on a real cheap phone; Next or React getting much lighter.

This replaces the "about 150 KB" in ADR-0025's context. ADR-0025's decision stands.

## Verification
- `apps/web/e2e/budget.spec.ts` measures every preview page, and fails when `zod` is imported into a browser part.
- `node scripts/lighthouse.mjs <path>` prints the median of 3 runs.
