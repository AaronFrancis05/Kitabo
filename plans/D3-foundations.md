# D3 · Foundations (Figma variables), direction A

Status: done (s94; the tabular-figures check moved to F01 by the user, V130)

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** s90: "create the Design file, then build the variables" (direction C). s91: "Direction A is better" → full switch, work stays in the Design file (ADR-0024).
**Builds on:** D2, [ADR-0024](../docs/adr/0024-visual-direction-counter-book.md) (supersedes ADR-0029's direction) · **Gate:** D1 (re-decided s91) · **Branch:** worktree `d1-research-moodboard` (nothing committed yet)

## Goal
Figma variables and styles for direction A in the existing Design file: the three stones, charcoal ink, the grey-green button and the state signals; a Literata type scale with tabular figures checked on money; 4 pt spacing, radii and elevation. Every text pair is checked against WCAG AA, so D4–D6 build on values that already pass.

## Out of scope
- Icons (D4, plan on hold until this is done), components (D5), screens (D6).
- `packages/tokens` and self-hosted font files: F01, after Gate D2.

## Decisions
- **Direction A in full** (user, s91; ADR-0024). Values come from `.taste-skill/quiet-instrument/direction.json`; step 2 checks tile A against them.
- **Re-value in place** (user, s91): same file, same collections, same variable and style names where the meaning holds, so bindings carry over. C is saved as the Figma version "Direction C foundations (s90)", id `2435769872698211997`.
- **Carried over from s90:** one colour mode (`Light`); every variable has explicit scopes and WEB code syntax; state colours are muted earth hues (the user's choice) with a word, an icon and their own border (`Signal` variables), re-audited on the stones.
- **Default:** muted ink is darkened until it passes 4.5:1 on the panel (it's 4.30 today), not confined to the page ground. It's used in rows and cards, which sit on panels in an achromatic ledger. The darkest value that still reads as "muted" next to the 9.82:1 ink is picked by computation in step 3.
- **Default:** Money styles use Literata 600. ADR-0024 accepts the risk that serif figures are less punchy, and the heavier weight answers part of it.
- **Default:** the `fold/*` dimension variables (C's folded corner) are deleted. A has no motif, and an unused token invites misuse.
- **User (s92):** panel stays `#E4E1DD` (direction.json), not the tile's `#E2DFDB`.
- **User (s92):** add a card surface: primitive `stone/50` `#F7F6F4` + Color `bg/card` (Color 24 → 25), as tile A draws it.
- **Default (s92):** radii from tile A: card 4, control 2 (plan: "from tile A"); cards stay flat (tile A has no shadows), Elevation/1–3 kept for overlays only.
- **Default:** shadows are tinted charcoal, not cobalt. The chrome of an achromatic ledger holds no hue.

## Context
- Invariants touched: none (Figma only). Design rules: `.claude/rules/design.md` (read by hand; its "Direction C" line is an open conflict until rewritten).
- ADRs: 0024 (decision), 0023 (the Design-file part still stands).
- Facts: V140 and V141 (Bricolage tnum; Plugin API can't set OpenType features); the new Literata fact from step 1 gets an ID ≥ V122 (see the numbering clash in docs/adr/README.md).
- Skills: `figma-use` (before every use_figma) + `figma-generate-library`.
- Figma: file **Kitabo — Design** `NzSyyzAwgFzot9Ou5fzCCA`, page `00 Foundations` (0:1), specimen frame 4:3; tabular column 4:141 (texts 4:142–4:146); Money specimens 4:129, 4:132, 4:135, 4:138. FigJam board `7bbxr5Yb5pv5OzlnRWIW6n`, page `01 Directions` (39:1808), tile A (node ID found in step 2).

## Design
| Collection | Today (C) | Change for A |
|---|---|---|
| Primitives (17) | sand, cobalt, earth inks/tints, cobalt-tinted shadows | stones `#EEECEA` `#E4E1DD` `#CDC3B6`, ink `#333231`, muted ink (step 3), grey-green `#5C6B54`, white; earth inks/tints kept if they pass; charcoal-tinted shadows. Cobalt and sand primitives deleted |
| Color (24) | aliases | re-pointed: `bg/page`→stone 1, `bg/tile`→stone 2, `bg/field`→stone 3, `bg/landing`→stone 1, `bg/inverse`→ink, `action/primary`→grey-green, `action/on-primary`→white, `focus/ring` ≥ 3:1 on every ground |
| Signal (12) | words, icons, borders | unchanged |
| Dimension (21) | space, radius, fold | space unchanged; radii from tile A; `fold/*` deleted (→ 18) |
| Typography (29) | Bricolage | `type/family` = Literata; sizes and leading per A (display leading 1.05, text 1.6, tracking −0.02 em on display) |

Text styles keep their 14 names; Display uses 500 with italic only for titles where A says so, Body 400, emphasis 600, Money 600.

## Cost
0 USD AI, 0 WhatsApp sends. One font file download (OFL) for step 1.

## Steps
- [x] 1. Literata facts: read `tnum` (and `lnum`) from the font's GSUB FeatureList (google/fonts `ofl/literata`, Node script, as V140); list Literata's styles and axes in Figma (`listAvailableFontsAsync`) (check: fact row with URL and date; styles listed)
- [x] 2. Read tile A on the board: node ID, swatches, radii, card style, shadow use; compare with ADR-0024 (check: values listed; mismatches logged in this plan)
- [x] 3. Colour: re-value Primitives, re-point Color, compute muted ink and focus ring, re-audit the state hues (check: contrast audit from live values, all text ≥ 4.5:1 and borders/focus ≥ 3:1, 0 fail; break: one pair forced below → FAIL → restored → PASS)
- [x] 4. Type: Literata family, sizes, leading, tracking, 14 styles rebound (check: every style resolves to Literata; specimen screenshot, no clipped text)
- [x] 5. Dimension and elevation: radii from tile A, `fold/*` deleted, Elevation/1–3 re-tinted (check: counts per collection; 0 `ALL_SCOPES`; 0 missing web code syntax)
- [x] 6. Specimen page: header and notes rewritten for A, contrast labels from step 3 (check: screenshot of 4:3 read; no clipped text; no C wording left)
- [x] 7. (Closed s94 without passing: the probe failed twice, and the user moved the check to an F01 browser test, V130.) **User:** switch on tabular figures in the 4 Money styles (Edit style → Type details → Numbers → Tabular; V141). Then the probe reads `TNUM` on 4:142–4:146 and the column screenshot shows the digits lined up (check: the three 11-character amounts have equal widths)

## Acceptance criteria
- WHEN any text pair in Color is used THEN its contrast is ≥ 4.5:1; borders and focus ≥ 3:1.
- WHEN money is shown in a Money style THEN its digits line up in a column (equal widths for equal character counts). **Not met in Figma (V130); moved to F01**, measured in a browser with `font-variant-numeric: tabular-nums` (user, s94).
- WHEN a designer opens a variable picker THEN no variable offers `ALL_SCOPES`, and every variable has a WEB code syntax.

## Verification
- Contrast audit (use_figma, live aliases resolved) + break test; probe of `openTypeFeatures` on the Money nodes; screenshots of 4:3 and 4:139.
- History (direction C, s90): 103 variables, 14 text styles, contrast 17 pairs min 4.78:1, break 3.93 FAIL → 7.33 PASS. s91: tabular check FAILED: `openTypeFeatures` `{}` on all 9 Money nodes (all linked to their styles); "UGX 111,111" 134 px vs "UGX 652,000" 193 px. Superseded by the switch to A before it was fixed.

## Risks and open questions
- Literata may lack `tnum` (unchecked). If so, D3 proposes a figures-only companion face in a new ADR (ADR-0024).
- Darkening muted ink may make it too close to the main ink; step 3 shows both side by side before choosing.

## Progress
2026-12-22 · s90 · direction C built (steps then 1–6); the tabular step waited on the user.
2026-12-22 · s91 · tabular check failed (above); user switched to direction A (ADR-0024); C saved as Figma version `2435769872698211997`; plan rewritten for A; approved, build in a fresh session (user).
2026-12-22 · s92 · step 1: V122, Literata has `tnum` + `lnum` (default figures proportional lining); 16 styles in Figma (`SemiBold`, no space). Step 2: tile A = FigJam node `40:1808` (116 nodes). Matches direction.json: page `#EEECEA`, band `#CDC3B6`, ink `#333231`, muted `#6B6763`, grey-green `#5C6B54`, white on the button, Literata 400/500/600 only. **Mismatches:** (a) panel is `#E2DFDB` on the tile (swatch label too), `#E4E1DD` in direction.json; (b) the tile adds a card surface `#F7F6F4` (3 of 4 dashboard cards, the WhatsApp proof, the secondary button), absent from direction.json and this plan; (c) grey-green also marks the "Balances match" badge (dot + text), not only the button; (d) radii are card 4 / button 2 on the tile vs card 8 / control 6 in `app/direction.json` (plan says "from tile A" → 4 / 2); (e) no shadows on the tile. Contrast on `#F7F6F4`: ink 11.85, muted 5.19, grey-green 5.27; on `#E2DFDB`: muted 4.22, grey-green 4.29. User: panel `#E4E1DD`, add `bg/card`. Step 3: primitives renamed + re-valued in place (no `sand/*`, `cobalt/*` names left; IDs kept so aliases hold): `stone/50` `#F7F6F4`, `stone/100` `#EEECEA`, `stone/200` `#E4E1DD`, `stone/300` `#CDC3B6`, `charcoal/900` `#333231`, `charcoal/600` **`#64615D`** (muted: 2nd-lightest passing, panel 4.73, ink/muted 2.08), new `sage/700` `#5C6B54` (12:2), `white` (12:3); shadows charcoal 8/10/16 %. Primitives 19, Color 25 (`bg/card` 12:4). Earth hues kept (pass on page, panel, card); muted and state text fail on `bg/field` (band) and are barred there in the descriptions. Audit from live values: 39 pairs (27 text, 12 non-text), 0 fail, min text 4.73; break: muted → `#6B6763` → FAIL (4.30) → restored → PASS. Step 4: `type/family` = Literata; 14 styles Literata (Display/Heading Medium, Body/Caption Regular, Label + Money SemiBold), 3 bindings each, 29 Typography variables; scale Display 64/68 · 48/52 (−2 %), Heading 28/36 · 22/30 · 18/26, Body 18/28 · 16/26 · 14/22, Label 14/20, Caption 13/20, Money 48/52 · 30/36 · 16/24 · 14/20; 100/100 texts on 00 Foundations styled + Literata. Display descenders were clipped by `clipsContent` on 54 specimen frames → off → screenshot shows them whole. Optical sizing in Figma not checked (Figma lists static instances); the web gets `font-optical-sizing: auto` in F01. Step 5: radius sm 2 / md 4 (tile A), lg 8 / xl 12 (default: overlays, sheets), full 999; `fold/*` deleted (0 bindings first); Elevation/1–3 charcoal 8/10/16 % via primitives, cards flat. Check: 103 variables (19 / 25 / 12 / 18 / 29), 0 `ALL_SCOPES`, 0 missing WEB syntax, 0 `sand`/`cobalt`/`fold` names; 14 text styles all Literata; 3 effect styles. Step 6: 37 texts rewritten (header, note, ratios from the step-3 audit, type labels), 2 tiles added for `bg/card` (13:2, 13:6), long texts wrapped at 1200, Elevation cards bound to `radius/lg` (were 20 hard-coded); sweep for C wording (direction C, Bricolage, ADR-0029, fold, cobalt, sand, old ratios) 0 hits; screenshot `design/d3/foundations-a-s92.png` (4:3, 1328 × 2784): no clipped text.
2026-12-22 · s93 · step 7 probe **FAILED** after the user reported Tabular on: `openTypeFeatures` `{}` on 4:142–4:146 and on the 4 Money specimens 4:129/132/135/138 (all linked to `Money/XL·L·M·S`, Literata SemiBold, `wght` 600); widths of the three 11-character amounts 184 / 156 / 189 px ("UGX 652,000" / "UGX 111,111" / "UGX 300,000"); screenshot `design/d3/tabular-column-s93.png` shows the digits not lined up. Text styles don't expose `openTypeFeatures` in the Plugin API (read error), so the check is on nodes only. Step 7 stays open; D3 not closed.
2026-12-22 · s94 · step 7 re-probe **FAILED again**, results identical to s93: `openTypeFeatures` `{}` on all 9 Money nodes (styled segments too; all linked to `Money/*`, Literata SemiBold `wght` 600); widths 184 / 156 / 189 px; screenshot `design/d3/tabular-column-s94.png` shows "UGX 111,111" visibly narrower. The user's message allowed for "Tabular isn't offered for Literata", and the probe can't tell that apart from "not saved on the style". D3 not closed; waiting on the user's choice of path. **User chose: verify on the web.** Label 4:140 rewritten to state that the figures shown are proportional (V130) and wrapped at 1168 (column 4:139 is 1168 × 264, nothing clipped). The 4 `Money/*` style descriptions now read "tabular figures in code … Figma shows them proportional (V130)". Fact V130 added. ADR-0024 Validation amended; design.md line 28 and context-map F01 row updated (user yes). D3 closed.

## Result
Direction A's foundations are live in the Design file `NzSyyzAwgFzot9Ou5fzCCA`: 103 variables (Primitives 19, Color 25, Signal 12, Dimension 18, Typography 29), 0 `ALL_SCOPES`, 0 missing WEB syntax; 14 Literata text styles; 3 charcoal effect styles. Contrast: 39 pairs, 0 fail, minimum text ratio 4.73, and the break test failed then passed (s92). Specimen page 4:3: `design/d3/foundations-a-s92.png`. **One acceptance criterion is not met in Figma:** Money digits don't line up (V130; `design/d3/tabular-column-s94.png`). The user moved that check to F01, a browser test with `tabular-nums`. ADR-0024's Validation line was amended to match (user, s94), and design.md and the context map's F01 row now carry the check.

## What we learned
Figma's Plugin API can read OpenType features but not set them, either on nodes or on styles (V141). Figma also may not apply a feature that the font file has (V130), so "the font has `tnum`" doesn't mean "the mock-up shows `tnum`". A check that depends on hand-set UI state needs a fallback path in the plan from the start. Check the font file's own feature table before deciding a face lacks a feature; Figma only shows what's switched on. A direction is cheapest to change before components: D3's structure (names, scopes, bindings, audit) survived the switch, and only values moved.

## Next session
"D3 is done. In the worktree `.claude/worktrees/d1-research-moodboard`, review the D4 plan (plans/D4-icon-system.md) for direction A and the D3 variables, then stop for approval. Figma file NzSyyzAwgFzot9Ou5fzCCA."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

Design file [`NzSyyzAwgFzot9Ou5fzCCA`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA); C built (s90), saved as version `2435769872698211997` (s91); **A steps 1–6 (s92):** V122; 103 variables (19/25/12/18/29), 0 `ALL_SCOPES`, 0 missing WEB syntax; 14 Literata styles; contrast 39 pairs 0 fail, min 4.73, break 4.30 FAIL → PASS; [specimen](../design/d3/foundations-a-s92.png) no clipped text; version `2435782096201881303`. Step 7 tabular probe failed s93 + s94 ([column](../design/d3/tabular-column-s94.png): 184/156/189 px); user moved the check to an F01 browser test (V130); closed s94
