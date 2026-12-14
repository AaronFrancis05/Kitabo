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
- **Gate D1:** the user picks one of 3 directions before foundations. **Gate D2:** no `apps/web` UI, tokens or components until the user approves the Figma screens. memory.md shows both gates.
- **design-taste-frontend** sets the landing-page direction. **impeccable** handles the dashboard, the design system, critique and polish. Both share one palette and one typeface.
- References come from free galleries (Dribbble, Behance, SaaS Pages, Land-book, Lapa Ninja, One Page Love and others in BUILD_PLAN §1), not Mobbin. Captures use headless local Chrome.

## No AI slop
- No emoji as icons, no gradient blobs, and no fake logo bars, testimonials, user counts or invented stats.
- No lorem ipsum. Sample UGX data must add up, and the figures must agree across screens.
- Copy is plain English. Luganda copy is reviewed by a native speaker.

## System
- Icons come from the Figma icon system (24 px grid, 1.5 px stroke, round caps) and are exported to `packages/icons`. The specification is BUILD_PLAN §6 D4.
- Every image slot is listed in `assets/images/manifest.json` with its source, licence and photographer.
- Money in the UI uses tabular figures. UGX has no decimals (V36), so format with `Intl.NumberFormat` (V37), never by hand.
- Every tax figure is labelled **"estimate, not tax advice"**.
- What makes Kitabo stand out is designed in (BUILD_PLAN §6): proof behind every number, the "balances match" badge, zero-typing capture, expiring loan packs and dated tax rules.

## Quality bar
- Every screen meets WCAG AA and scores Lighthouse mobile ≥ 90 on a 3G budget, with about 150 KB of gzipped JS or less per dashboard route.
- Before presenting screens, run an impeccable critique and an accessibility review (D-review).

## Building from Figma (Stage F)
- Read the installed Next.js version and its bundled docs, if it ships them, before writing code (Q25). `apps/web` holds no secrets and calls only `apps/api`.
- Use `get_design_context` per node, after loading the `figma-design-to-code` skill. Map every value to a token, and list any missing value as a proposed token. Never put a raw colour, font or radius in a component.
- Screenshot at 390, 768 and 1440 px for the landing page, and at 390 and 1280 px for the dashboard. Compare with the approved frames, list the differences, fix them, and repeat.
- Every data screen handles loading, empty, error and offline states.
- Security headers and CSP: SEC-12 and SEC-46 in docs/security/threat-model.md.
