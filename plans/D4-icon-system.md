# D4 · Icon system

Status: done (s96). Built in Figma file `NzSyyzAwgFzot9Ou5fzCCA`, page `01 Icons`; worktree `d1-research-moodboard`, not committed.

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "…close out plans/D3-foundations.md, then start D4 (icon system)." (s91)
**Builds on:** D3 foundations for direction A (variables in file `NzSyyzAwgFzot9Ou5fzCCA`), ADR-0024 · **Gate:** none (Gate D2 still blocks `packages/icons`) · **Branch:** worktree `d1-research-moodboard`, like D1–D3 (nothing committed yet)

## Goal
Every Kitabo screen and WhatsApp mock-up in D5–D7 can use one consistent icon set from the Figma Design file: common UI glyphs plus about 20 icons for Kitabo's own ideas (MoMo statement, EFRIS receipt, proof, "balances match", loan pack…). Each icon comes at 16, 20 and 24 px with a 1.5 px round stroke and takes its colour from a D3 variable, so a state chip, a button or a transaction row recolours it without detaching. F01 can export the set as clean SVG.

## Out of scope
- `packages/icons` (SVG → React components, `currentColor`, licence file): F01, after Gate D2.
- Components that use icons (buttons, chips, rows) and the accessible names of icon-only buttons: D5.
- Illustrations, empty-state art, the logo: not in BUILD_PLAN §6 D4.

## Decisions
- **Base set: Phosphor regular** (user, s91). MIT, one licence; drawn at a 256 grid with stroke 16 and round caps and joins, which is 1.5 px at 24 px (V143). Lucide was rejected: 2 px strokes and 2 px spacing rules, so every glyph would need re-stroking (V142).
- **1.5 px stroke at every size** (user, s91): 16, 20 and 24 px all keep 1.5 px, for legibility on low-end phones in daylight. 16 px glyphs whose details merge get a simplified 16 px drawing.
- **Default:** colour comes from existing D3 variables, not new `icon/*` ones. Icons sit beside text, so they use the same colours. This needs `STROKE_COLOR` + `SHAPE_FILL` added to `text/primary`, `text/secondary`, `text/on-inverse` and `action/on-primary` (today `TEXT_FILL` only). The `state/*/fg` variables already allow it.
- **Default:** strokes stay live strokes (not outlined), so the stroke weight stays checkable and the F01 export keeps `stroke-width`.
- **Default:** one component set per icon, named `Icon/<name>`, variant property `Size` = 16 | 20 | 24. Phosphor-based icons keep Phosphor's name, which makes attribution and F01 mapping easy.
- **User (s95):** the 4 `Signal` `state/*/icon` strings name the D4 icon (`review`, `warning-circle`, `wifi-slash`, `balances-match`); today they read `question`, `alert`, `no-signal`, `check`, which match no planned icon. Code looks icons up by this string, so it must equal the `Icon/<name>` component name.
- **Default:** no brand marks. No MTN, Airtel, WhatsApp, URA or EFRIS logos or colours; "MoMo statement" and "EFRIS receipt" are generic drawings.

## Context
- Invariants touched (CLAUDE.md #): none (Figma only). Design rules: design.md "No AI slop" and "System" (icon spec).
- ADRs: [ADR-0024](../docs/adr/0024-visual-direction-counter-book.md) (direction A: quiet, achromatic ledger, no motif); icons stay plain line glyphs to match.
- Doc sections: BUILD_PLAN §6 D4 (the spec), §6 "What makes Kitabo stand out".
- Facts: V142 (Lucide), V143 (Phosphor), V141 (Plugin API can't set OpenType features; not needed here). Q60 (Figma AI credits; was Q52, renumbered s95 because `b23-auth-otp` now uses Q52).
- Area rules to read by hand: [.claude/rules/design.md](../.claude/rules/design.md).
- Skills: `figma-use` (before every use_figma), `figma-generate-library` (icons are library assets). The figma-use routing rule: existing artwork (Phosphor SVGs) is imported with use_figma; a new drawing with no Phosphor base starts from `generate_vector_illustration`, then is refined with use_figma.
- Figma: file **Kitabo — Design** `NzSyyzAwgFzot9Ou5fzCCA`, one page today (`00 Foundations`, 0:1); state chips 4:82, 4:85, 4:88, 4:91 (in 4:81, inside 4:79) have 20 × 20 icon slots 4:83, 4:86, 4:89, 4:92, named `icon slot: question|alert|no-signal|check (D4)`. Colour variables checked live (s95): `text/primary` → `charcoal/900`, `text/secondary` → `charcoal/600`, `text/on-inverse` → `stone/100`, `action/on-primary` → `white`, all `TEXT_FILL` only; `state/*/fg` (ochre/brick/graphite/moss 700–800) already `SHAPE_FILL, TEXT_FILL, STROKE_COLOR`.

## Design
- **Principle:** one drawing rule (24 grid, 1.5 px round stroke, ≥ 1.5 px padding) checked by a script, not by eye, so 156 variants (52 icons × 3 sizes) can't drift.
- **Grid:** 24 × 24 frame, live area 21 × 21 (Phosphor's 16-unit inset at 256 = 1.5 px). Stroke centred on the path, caps and joins `ROUND`. 20 and 16 px variants: geometry scaled by 20/24 and 16/24, stroke reset to 1.5. Padding scales with the geometry: the stroke's outer edge stays ≥ 1.5 / 1.25 / 1.0 px from the frame edge at 24 / 20 / 16 px (Phosphor's 16-unit inset), less the extra 0.125 / 0.25 px per side that resetting the stroke to 1.5 adds at 20 / 16 px.
- **Colour:** every stroke and every filled dot bound to `text/primary` in the component; instances override to `text/secondary`, `text/on-inverse`, `action/on-primary` or `state/*/fg`.
- **Common UI glyphs (Phosphor regular, about 32):** house, list, x, caret-left, caret-right, caret-down, arrow-left, plus, magnifying-glass, funnel, dots-three, pencil-simple, trash, download-simple, upload-simple, copy, link, eye, eye-slash, gear, sign-out, user, users, bell, calendar-blank, clock, info, warning-circle, wifi-slash, check, camera, circle-notch. Names are checked against the Phosphor repo in step 1; a 404 is replaced by the nearest name and logged here. **Step 1 (s96): all 32 returned 200, none renamed.**
- **Domain icons (20)**: each starts from the nearest Phosphor geometry (MIT allows changes) and falls back to `generate_vector_illustration` only when none fits.

| # | Icon | Means | Starts from: Phosphor base (fixed in step 1) |
|---|---|---|---|
| 1 | momo-statement | a mobile-money statement | page + phone: `file-text` + `device-mobile` |
| 2 | efris-receipt | a fiscal receipt | receipt + small code mark: `receipt` + `qr-code` |
| 3 | voice-note | a voice note (Luganda or English) | microphone + waveform: `microphone` + `waveform` |
| 4 | wallet | a mobile wallet account | wallet: `wallet` |
| 5 | cash | the cash account | money: `money` |
| 6 | sacco | a SACCO (savings group) | users-three + coin: `users-three` + `coin` |
| 7 | loan-pack | the loan-ready pack | stack of pages + coin: `files` + `coin` |
| 8 | tax | the tax estimate | page + percent: `file` + `percent` |
| 9 | expiring-share | a share link that expires | link + timer: `link` + `timer` |
| 10 | consent | a consent given | hand + check: `hand` + `check` |
| 11 | review | needs your help (state) | question in a circle: `question` |
| 12 | language | change language | translate: `translate` |
| 13 | proof | see the proof behind a number | page + crop corners: `file` + `crop` |
| 14 | balances-match | balances match the statement (state) | two lines + check: `equals` + `check` |
| 15 | money-in | money in | arrow into a tray: `tray-arrow-down` |
| 16 | money-out | money out | arrow out of a tray: `tray-arrow-up` |
| 17 | transfer | a transfer pair, not a cost (invariant 6) | two arrows between wallets: `arrows-left-right` + `wallet` |
| 18 | fee | a fee | coin + minus: `coin` + `minus` |
| 19 | receipt-photo | snap a receipt | camera + receipt: `camera` + `receipt` |
| 20 | access-log | who opened a loan pack | eye + list: `eye` + `list-bullets` |

- **State slots on `00 Foundations`:** review → `review`, error → `warning-circle`, offline → `wifi-slash`, balances match → `balances-match`, each at `Size=20` (the slots are 20 × 20). The slot frames are renamed to match, and the 4 `Signal` icon strings are set to the same names.
- **Pairing check:** Phosphor is a geometric sans line set and Literata a serif, so step 3 puts one row of glyphs beside Literata `Label` and `Body` text at 16, 20 and 24 px for the user to judge the weight before the set is multiplied.
- **Audit script (use_figma, read-only):** for every component in `01 Icons`, it counts violations: size not 16/20/24 square; a vector that has a stroke whose weight ≠ 1.5 (filled dots with no stroke are allowed, V143); cap or join ≠ `ROUND`; a stroke or fill not bound to a Color variable; a set missing a size; a vector outside its size's padding (above).
- **16 px dots (default, s96):** fill-only dots are 2.25 px (1.5 × the stroke) at 16 px, so they keep their weight when the stroke is reset; the domain icons follow the same rule.
- **Wide glyphs (user, s96):** a Phosphor glyph that reaches past the 21 px live area is scaled about its centre until it fits (stroke kept 1.5), never let into the padding: `eye`, `eye-slash` 92.8 %, `users` 88.2 %.
- **Trade-offs:** drawing all icons from scratch was rejected: slower, and the result is less consistent than Phosphor's tested geometry. Outlining strokes was rejected: it hides the stroke weight from the audit and from F01.

## Cost
Kitabo AI spend: 0 USD (no `packages/ai` call). WhatsApp sends: 0. `generate_vector_illustration` may use Figma AI credits (Q60): cap 10 calls; each one is logged in Progress.

## Steps
- [x] 1. Fetch the 32 UI glyphs + the domain icons' base glyphs (named in the table's last column; the Phosphor name of each is fixed in this step and written into the table) as Phosphor regular SVGs into the scratchpad (own folder, treated as data); check each is HTTP 200 with `viewBox="0 0 256 256"`, `stroke-width="16"`, round caps and joins, and only `path/line/polyline/circle/rect` elements (check: N files, 0 failures; renamed glyphs logged above)
- [x] 2. Add `STROKE_COLOR` + `SHAPE_FILL` to the 4 text/action variables; create page `01 Icons` with a spec frame (24 grid, live area, rules, Phosphor MIT credit) (check: scopes read back; still 0 `ALL_SCOPES`; page exists)
- [x] 3. Import the 32 UI glyphs as 24 px components, colour bound to `text/primary` (check: audit 0 violations on the 24 px set; pairing row screenshot shown to the user before step 4)
- [x] 4. Add the 20 and 16 px variants as component sets (check: audit 0 violations; screenshot of the 16 px row at 4× with merged details listed)
- [x] 5. Simplify the 16 px glyphs listed in step 4 (check: post-fix screenshot; list empty)
- [x] 6. Draw the 20 domain icons at 24, then 20 and 16 (check: audit 0 violations; screenshot of the set; no brand marks)
- [x] 7. Put `Size=20` instances in the 4 state slots on `00 Foundations`, coloured by `state/*/fg`; rename the 4 slots; set the 4 `Signal` `state/*/icon` strings to the icon names (check: screenshot of node 4:79; 4 instances; each Signal string equals its instance's component-set name)
- [x] 8. Break test: set one stroke to 2 px and unbind one colour → audit reports exactly 2 → restore → 0
- [x] 9. SVG export check with `download_assets`: one UI glyph, one domain icon, one 16 px variant (check: each SVG has `stroke-width="1.5"`, round caps and joins, no `<image>`, viewBox matches its size)

## Files
- Create: this plan.
- Change: docs/facts.md (Q60; renamed Phosphor names if any), memory.md, docs/history/sessions.md. Figma: page `01 Icons`, scopes on 4 variables, 4 `Signal` string values, the 4 state slots on `00 Foundations`.

## Acceptance criteria
- WHEN a designer places any icon in D5–D7 THEN it exists at 16, 20 and 24 px with a 1.5 px round stroke, and recolours through a variable without detaching.
- WHEN the audit script runs on `01 Icons` THEN it reports 0 violations; WHEN one stroke is changed to 2 px THEN it reports it.
- WHEN an icon is exported as SVG THEN it contains only vector strokes and fills, with no raster and no brand mark.

## Verification
- Audit script: 0 violations across all sets (counts: sets, variants, vectors).
- Screenshots: `01 Icons` page, 16 px row at 4×, state chips 4:79.
- **Break:** stroke 2 px + one unbound colour → audit 2 FAIL → restore → 0.
- SVG export check (step 9).

## Risks and open questions
- A 1.5 px stroke at 16 and 20 px can't sit on whole pixels at 1×; on 2× screens it is 3 px and sharp. Checked by eye in step 4's screenshot, not measured.
- Q60: Figma AI credit cost of `generate_vector_illustration` is unknown.
- Phosphor's own 16 px drawings are made for a 1 px stroke at that size (V143, "designed at 16 x 16px"), so ours at 1.5 px will be heavier than Phosphor's.

## Progress
2026-12-22 · s91 · plan written (review); user picked Phosphor regular and 1.5 px at every size. Same session: user switched to direction A (ADR-0024); folded-corner rule removed; on hold until D3-A is built.
2026-12-22 · s95 · reviewed against direction A and the live D3 variables: status, variant count (156), padding per size, stroke-less dots, Signal icon strings + slot names (step 7), base glyphs named in step 1, pairing check (step 3), Q52 → Q60. User: Signal strings renamed to the D4 names; plan approved, build in a fresh session.
2026-12-22 · s96 · step 1 done: 57 Phosphor regular SVGs (32 UI + 25 domain bases) from `raw.githubusercontent.com/phosphor-icons/core/main/raw/regular/<name>.svg`, all HTTP 200; check script: **57 files, 0 failures**; no UI glyph renamed. Two check-rule widenings, both plain vector shapes: `ellipse` (`coin`) and `polygon` (`stack`) allowed beside path/line/polyline/circle/rect; closed `circle`/`ellipse` exempt from the cap/join attribute check (the `warning-circle` ring has none; no visible effect; set to ROUND on import). Fill-only dots in `dots-three`, `info`, `list-bullets`, `question`, `wallet`, `warning-circle`, `wifi-slash` (allowed, V143). `stack` is a layers diamond, not pages, so loan-pack uses `files`.
2026-12-22 · s96 · step 2 done: 4 variables read back `SHAPE_FILL, TEXT_FILL, STROKE_COLOR`; `ALL_SCOPES` 0; page `01 Icons` 22:2 with spec frame 22:3 (grid 22:7, rules 22:55), all colours bound to D3 variables.
2026-12-22 · s96 · step 3 built, **not ticked**: 32 sets `Icon/<name>` (Size=24) in frame `UI glyphs` 24:2, strokes + dots bound to `text/primary`, caps/joins ROUND. Audit (EXPECT [24]): 32 sets, 32 variants, 79 vectors, **5 violations, all padding**: Phosphor's own wide glyphs reach past its 16-unit inset: `eye` 0.75 px (24:91), `eye-slash` 0.75 px (24:99, 24:100), `users` 0.21 px (24:121, 24:122); at 16 px `users` would cross the frame edge (clipped in SVG export). Stroke, cap, join, binding: 0. Pairing frame 25:2 (temporary detached copies at 20/16, stroke reset): [screenshot](../design/d4/pairing-check-s96.png); 24 px set: [screenshot](../design/d4/ui-glyphs-24-s96.png). Waiting on the user: pairing verdict + padding fix.
2026-12-22 · s96 · **user:** pairing weight works at 24/20/16; padding fix = shrink the 3 glyphs to fit (rule unchanged). `eye` + `eye-slash` scaled 92.8 %, `users` 88.2 % about their centre, stroke kept 1.5; min padding 1.51 px. Audit (EXPECT [24]): 32 sets, 32 variants, 79 vectors, **0 violations**. Step 3 done.
2026-12-22 · s96 · step 4 done: 64 variants (Size=20, Size=16) cloned from Size=24, geometry rescaled, stroke reset 1.5; order 16/20/24; pairing frame 25:2 now holds 27 real instances. Audit (EXPECT [16,20,24]): 32 sets, 96 variants, 237 vectors, **0 violations**. 16 px review frame 26:307 at 4×: [before](../design/d4/16px-review-4x-before-s96.png). Merged at 16: `eye-slash` (pupil arcs into slash), `wifi-slash` (middle arcs + slash knot), `users` (heads touch). Also light: fill-only dots scale with geometry (1.5 px at 16 vs 2.25 at 24): `dots-three`, `info`, `warning-circle`, `wifi-slash`. Other 28 clean.
2026-12-22 · s96 · step 5 done (16 px only): `eye-slash` pupil arcs dropped; `wifi-slash` middle arc pair dropped; `users` back-head arc now starts at its top (M172,56 A52 → 172,160), heads 1.27 px apart; dots 2.25 px (1.5 × stroke), `info` and `warning-circle` dots re-centred between ring and stem (0.875 px each side). Notes in each set's description. [After](../design/d4/16px-review-4x-after-s96.png); list empty. Audit: 32 sets, 96 variants, 233 vectors (237 − 5 + 1), **0 violations**.
2026-12-22 · s96 · step 6 done: 20 domain sets in frame `Domain icons` 30:133, composed on Phosphor's 256 grid (SVG `<g transform>` + stroke reset 1.5), auto-fitted to the live area and centred (`cash` 92.8 %, `sacco` 92.8 %). Two drafts redrawn after the first screenshot: `sacco` = `users-three` alone (coin + three people merged at 24 px; 3 people vs `users` 2 tells it from Team), `fee` = Phosphor `coin` with the minus on its face (corner minus looked detached). `transfer` = `arrows-left-right` alone (wallets unreadable at 24). 16 px: `momo-statement` middle row dropped, `access-log` pupil ring → 2.25 px dot; dots 2.25 px at 16. Still heavy at 16, left for the user: `consent`, `expiring-share`. [24 px at 2×](../design/d4/domain-24-2x-s96.png), [16 px at 4×](../design/d4/domain-16-4x-s96.png). No brand marks. `generate_vector_illustration`: 0 calls (Q60 not exercised). Audit (all): **52 sets, 156 variants, 496 vectors, 0 violations**.
2026-12-22 · s96 · step 7 done: `Size=20` instances in slots 4:83/86/89/92 (31:480 review, 31:484 warning-circle, 31:488 wifi-slash, 31:496 balances-match), strokes/fills bound to `state/*/fg`; slots renamed `icon: <name>`, their placeholder outline stroke removed; Signal `state/*/icon` = `review`, `warning-circle`, `wifi-slash`, `balances-match`, each equal to its instance's set name. 4:79 has 4 instances. [Screenshot](../design/d4/state-chips-4-79-s96.png).
2026-12-22 · s96 · step 8 done: `house` 24 (24:4) stroke 2 px + `check` 24 (24:166) stroke unbound → audit **2** (stroke weight 1, unbound stroke 1) → restored → **0** (52 / 156 / 496).
2026-12-22 · s96 · step 9 done: `download_assets` SVG of `house` 24 (24:5), `balances-match` 24 (30:260), `eye-slash` 16 (26:120): each `stroke-width="1.5"`, round caps + joins, no `<image>`, viewBox 0 0 24 24 / 24 / 16 ([files](../design/d4/export/)). The MCP export adds `<rect fill="#F5F5F5"/>` (page colour); the component's own `exportAsync({format:'SVG'})` has no rect and no image (component fills 0). Colours export as literal `#333231`.

## Result
Done. Page `01 Icons` (22:2): spec frame 22:3, `UI glyphs` 24:2 (32 sets), `Domain icons` 30:133 (20 sets), pairing check 25:2, 16 px reviews 26:307 and 31:369. 52 sets × Size 16 / 20 / 24 = 156 variants, 496 vectors, all 1.5 px round strokes bound to `text/primary`; audit 0, break 2 → 0. 4 text/action variables gained `STROKE_COLOR` + `SHAPE_FILL` (still 0 `ALL_SCOPES`). State chips on `00 Foundations` carry the D4 icons; the Signal icon strings match the set names. 0 USD, 0 sends, 0 Figma AI calls. Left for the user: `consent` and `expiring-share` are heavy at 16 px; `sacco` dropped its coin and `transfer` its wallets (see Progress).

## What we learned
- Phosphor's 16-unit inset is not universal: wide glyphs (`eye`, `eye-slash`, `users`) reach past it, so a padding audit must run on every import, not be assumed.
- Resetting the stroke at smaller sizes makes fill-only dots look light (they scale, the stroke does not); dots need their own size rule (2.25 px at 16).
- `createNodeFromSvg` + `rescale(24/256)` gives exact 1.5 px strokes; closed circles come in with cap `NONE` / join `MITER` and must be set to `ROUND`.
- Composites made of two shrunken Phosphor glyphs (coin + people, link + timer) blur at 24 px; one glyph with one added mark reads better.
- `download_assets` adds a page-colour background rect to SVGs; F01 should export with the Plugin or REST API, not this tool.

## Next session
"Plan D5 (components) in the worktree `.claude/worktrees/d1-research-moodboard`. Figma file NzSyyzAwgFzot9Ou5fzCCA; D3 variables + D4 icons (page `01 Icons`, `Icon/<name>`, Size 16/20/24) are done. Read .claude/rules/design.md first."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

page `01 Icons` (s96): 52 sets × 16/20/24 = 156 variants, audit 0 violations, break 2 → 0; [16 px at 4×](../design/d4/16px-review-4x-after-s96.png), [domain](../design/d4/domain-24-2x-s96.png), [state chips](../design/d4/state-chips-4-79-s96.png); SVG export 1.5 px round, no image ([files](../design/d4/export/)); 0 Figma AI calls
