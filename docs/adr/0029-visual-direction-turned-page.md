# ADR-0029: Visual direction C (The turned page), with design work in a Figma Design file

- **Status:** direction superseded by [ADR-0024](0024-visual-direction-counter-book.md) (2026-12-22, s91); the Design-file decision stays accepted
- **Date:** 2026-12-22
- **Feature(s):** D2 (Gate D1); shapes D3–D7, F01–F16
- **Deciders:** user + Claude session 89
- **Number:** written as ADR-0023; renumbered on 2026-12-23, because B23 uses 0023 for web accounts

## Context
Gate D1 needs one visual direction before foundations (BUILD_PLAN §6 Stage D). The D1 board kept all 31 references (plan [D1](../../plans/D1-research-moodboard.md) Result). They agree on real traders photographed in their own world, money set large with figures that add up, proof beside the number, and expiring share links. They pull apart on three points: serif on cream versus heavy grotesk on deep green; warm rounded cards versus calm label-and-value rows; and one very large statement versus the product's own output versus a product phone in the hero.

[PRODUCT.md](../../PRODUCT.md) (s89, confirmed by the user) fixes the web user as the shop owner on a mid- or low-end Android phone, often in bright shop light, and the lead claim as "real profit, no typing".

The design-taste-frontend skill dealt three directions along those tensions (sector `finance`), drawn as style tiles on FigJam page `01 Directions` (board `7bbxr5Yb5pv5OzlnRWIW6n`, node 39:1808):
- **A, The counter book** (quiet-instrument, seed 1356505791): Literata on stone, with the WhatsApp summary as the hero.
- **B, Lit exhibits** (dark-room, seed 1398075284): Unbounded / Onest on deep green, with the statement line and its receipt as the hero.
- **C, The turned page** (one-motif, seed 867320558): Bricolage Grotesque, cobalt on sand, with the owner's result as the biggest statement.

The user first chose the existing FigJam board as the design file. A probe in s89 found that FigJam has no `figma.createComponent`; frames, the variables API and all the dealt typefaces are available. So components (D5) can't be built on the board, and the component-level `get_design_context` handoff in Stage F would have no components to work from.

## Decision
Kitabo's visual direction is **C, The turned page**. D3 onward (variables, icons, components, screens) lives in a new **Figma Design file** in the user's drafts. The FigJam board stays for research, directions and flows.

Specifics (tile 40:2041):
- **Type:** Bricolage Grotesque, one family. Display 600 (tracking −0.04 em, leading 0.92), text 400, emphasis 500. Tabular figures for money are to be confirmed in D3; if the face lacks them, D3 proposes a figures-only companion face in a new ADR.
- **Colour:** sand ground `#E6DBC7`, sand field `#D6C7AB`, cobalt `#062B8A` (ink, shapes and button), soft cobalt `#3A5AA8` (secondary text, never on the field: 3.9:1). App ground `#F4EFE6`, app tile `#DFE5F3`. No black and no second hue on the landing page.
- **Motif:** the folded corner of a book page ("Kitabo" means book). It is used as the button shape, the picture masks, the list bullets, and the card you turn to see the proof. It is never decorative on its own.
- **Landing hero:** "Real profit. No typing." beside the owner's result, set large on a cobalt turned-page block. The heroes in B and C are composition, not copy decided for launch.
- **Dashboard:** the pastel-consumer app style (pale same-hue tiles under one large radius, open plane). It is light, for daylight.
- **Kept from all directions:** the common ground of the board, the house rules (design.md "No AI slop"), WCAG AA, money as `Intl.NumberFormat` UGX, and "estimate, not tax advice" on every tax figure.

## Options considered
| Option | For | Against |
|---|---|---|
| C, The turned page (chosen) | The claim ("what you earned") is the largest thing on the page; a light ground reads in daylight; the motif ties the name to proof; contrast 8.9:1 cobalt on sand | One blue does everything, so review, error and offline states need a second signal; the motif can turn decorative if undisciplined |
| A, The counter book | Calmest and lightest; the real WhatsApp summary is the proof | Can read thin or bookish to a busy trader; a serif money figure is less punchy at a glance |
| B, Lit exhibits | The most dramatic; the proof pairing is the hero | A dark page is hard to read in a bright shop; Unbounded breaks "UGX 652,000" onto two lines at 44 px on a 390 px phone (measured on the tile) |
| Design work stays on the FigJam board | One file | No components (probe s89); D5 and the Stage F export weakened |

## Consequences
- Good: D3 starts from fixed type, colour and motif values; the Design file supports variables, components and `get_design_context`; the board keeps the research history.
- Bad / accepted risks: a second file to keep linked; state colours (needs review, error, offline, "balances match") are not yet designed and must stay distinguishable without relying on hue alone; tabular figures are not yet confirmed.
- What would make us revisit this: owners in the pilot misread the cobalt-only states, the motif fails the D-review critique, or Bricolage Grotesque has no usable tabular figures and no companion face passes review.

## Verification
- D3: every colour pair used for text is at least 4.5:1, and state colours pass WCAG 1.4.1 (not colour alone).
- D3: tabular figures render in the money styles (screenshot evidence).
- D-review (Gate D2): impeccable critique plus an accessibility review of screens built in this direction.
- The Figma Design file key is recorded in memory.md and linked from the board.
