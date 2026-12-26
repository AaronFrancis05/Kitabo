---
paths:
  - "apps/web/**"
  - "packages/tokens/**"
  - "packages/icons/**"
  - "assets/**"
  - "PRODUCT.md"
  - "DESIGN.md"
---

# Design and frontend rules (Stage D and F)

This file loads on its own only when a matching file is opened. **Figma work opens no repo file**, so Stage D sessions read it by hand first (CLAUDE.md → Gates).

## Gates and skills
- **Gate D1:** passed 2026-12-22, direction A (ADR-0024). **Gate D2:** passed 2026-12-24 (Figma version "Gate D2: screens approved 2026-12-24"). Changing an approved screen takes the user's yes.
- **Read [DESIGN.md](../../DESIGN.md) first:** tokens, layout, the question each screen answers, motion. When a skill disagrees with an ADR, DESIGN.md or PRODUCT.md, the project wins.
- **Skills by step** (s99 audit; load only the ones for the step):
  - D5: `figma-use` + `figma-generate-library`; `dataviz` for charts.
  - D6 dashboard: **impeccable** `shape` per screen, then `figma-generate-design`; check against design-taste-frontend `references/app-screens.md` §5, §7, §11, §12. D6 landing: **design-taste-frontend**.
  - D7: `figma-add-prototyping`. D-review: impeccable `critique`, `design:accessibility-review`, `design:ux-copy`.
  - F02+: `figma-design-to-code`, `vercel-react-best-practices`, `vercel-composition-patterns`; `vercel-react-view-transitions` for motion.
  - Closing a screen: `inspect.mjs --app`, impeccable `audit` then `polish`, `web-design-guidelines` (skip its Title Case rule; Kitabo uses sentence case).
  - Not used: `gsap-*` (ADR-0025), `production-frontend-design` (its own process and shadcn defaults), impeccable `bolder`/`overdrive` on the dashboard.
- References come from free galleries (Dribbble, Behance, SaaS Pages, Land-book, Lapa Ninja, One Page Love and others in BUILD_PLAN §1), not Mobbin. Captures use headless local Chrome.

## No AI slop
- No emoji as icons, no gradient blobs, and no fake logo bars, testimonials, user counts or invented stats.
- Not the model's habits: an italic accent word in a headline, 01/02/03 section labels, monospace labels, or pill-shaped buttons (pills are for badges and chips).
- No lorem ipsum. Sample UGX data must add up, and the figures must agree across screens.
- Copy is plain English. Luganda copy is reviewed by a native speaker.

## System
- Icons come from the Figma icon system (24 px grid, 1.5 px stroke, round caps) and are exported to `packages/icons`. The specification is BUILD_PLAN §6 D4.
- Icons live on Figma page `01 Icons` as `Icon/<name>`, Size 16/20/24, recoloured through `text/*` or `state/*/fg`; export SVG with the Plugin/REST API, not `download_assets` (it adds a background rect).
- Every image slot is listed in `assets/images/manifest.json` with its source, licence and photographer.
- Money in the UI uses tabular figures (`font-variant-numeric: tabular-nums`). The `type-money-*` classes set them, and `pnpm test:web` proves the columns (V231); Figma can't show them (V130), so mock-ups are a few px off. UGX has no decimals (V36), so format with `Intl.NumberFormat` (V37), never by hand.
- Every tax figure is labelled **"estimate, not tax advice"**.
- **Direction A** (ADR-0024): Literata, three stones (page `#EEECEA`), charcoal ink `#333231`, grey-green `#5C6B54` on the button and the main chart data (`chart/main`) only, achromatic-ledger dashboard, no motif. D3+ lives in the Figma Design file `NzSyyzAwgFzot9Ou5fzCCA`; FigJam has no components.
- What makes Kitabo stand out is designed in (BUILD_PLAN §6): proof behind every number, the "balances match" badge, zero-typing capture, expiring loan packs and dated tax rules.
- **In code (F01):** CSS Modules with `var(--…)` from `@kitabo/tokens`, `type-*` classes for text, icons from `@kitabo/icons`. No `style` prop: the CSP blocks it, so size drawn shapes with SVG attributes. After a Figma change, update `packages/tokens/figma.json` (check with `read.figma.js`) or `packages/icons/svg`, then run that package's `build`.
- **Parts (F02):** build screens from `apps/web/src/ui`. A page goes in `PageFrame`, a data block through `StateBlock`, an amount through `Money`; client code only where something reacts.

## Motion (ADR-0025)
- CSS and React `ViewTransition` only, with no animation library. One signature move: a number opens into its proof. The full table is in DESIGN.md.
- Every duration and curve is a `Motion` token, and every animation has a reduced-motion version. Money never counts up or rolls.
- Browser Back skips view transitions (V132), so the proof has its own URL and must close correctly with no animation.

## Quality bar
- Every screen meets WCAG AA and scores Lighthouse mobile ≥ 90 (median of 3, a busy shop's data), with at most 20 KB of our own gzipped JS per dashboard route on first load (ADR-0052).
- Measure with `node scripts/lighthouse.mjs <path>` (add `--signed-in` for a page behind sign-in), on mains power, with nothing else running.
- Before presenting screens, run an impeccable critique and an accessibility review (D-review).

## Building from Figma (Stage F)
- Read the installed Next.js version and its bundled docs in `apps/web/node_modules/next/dist/docs/` before writing code (V48). `apps/web` holds no secrets and calls only `apps/api`.
- Use `get_design_context` per node, after loading the `figma-design-to-code` skill. Map every value to a token, and list any missing value as a proposed token. Never put a raw colour, font or radius in a component.
- Screenshot at 390, 768 and 1440 px for the landing page, and at 390 and 1280 px for the dashboard. Compare with the approved frames, list the differences, fix them, and repeat.
- Every data screen handles loading, empty, error and offline states, modelled as one state type rather than loose booleans. Filters, tabs and the open proof live in the URL.
- Test with the longest name, a 9-digit amount, labels 40% longer, 360 px width and 200% zoom.
- Security headers and CSP: SEC-12 and SEC-46 in docs/security/threat-model.md.
