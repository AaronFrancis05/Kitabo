# ADR-0024: Visual direction A (The counter book) replaces C

- **Status:** accepted
- **Date:** 2026-12-22
- **Feature(s):** D2 (Gate D1, re-decided); shapes D3–D7, F01–F16
- **Deciders:** user + Claude session 91
- **Supersedes:** the direction part of [ADR-0029](0029-visual-direction-turned-page.md). Its other decision stays in force: D3 onward lives in the Figma Design file **Kitabo — Design** (`NzSyyzAwgFzot9Ou5fzCCA`), and the FigJam board keeps research, directions and flows.

## Context
Gate D1 passed with direction C on 2026-12-22 (s89, ADR-0029), and D3 built C's foundations the same day (s90: 103 variables, 14 text styles). C's tabular figures were never switched on in Figma (D3 step 7 failed in s91). Looking at the three tiles on FigJam page `01 Directions` (board `7bbxr5Yb5pv5OzlnRWIW6n`, node 39:1808), the user judged **A, The counter book** the better direction (s91). They chose a full switch, not a hybrid, and asked that the work stay in the Design file. C's foundations are saved there as the named version "Direction C foundations (s90)", id `2435769872698211997`.

## Decision
Kitabo's visual direction is **A, The counter book** (taste-skill direction `quiet-instrument`, seed 1356505791). The values below come from the dealt file `.taste-skill/quiet-instrument/direction.json` and its `app/direction.json`, which s89 drew onto tile A unchanged. D3 checks the tile against them.

- **Type:** Literata, one family. Display 500 with optical sizing on, tracking −0.02 em, leading 1.05, sentence case. Text 400, emphasis 600, italic for titles, leading 1.6. **Tabular figures for money are to be confirmed in D3** from the font file, as V140 did for Bricolage. If Literata lacks them, D3 proposes a figures-only companion face in a new ADR.
- **Colour, "three stones":** page `#EEECEA`, panel `#E4E1DD`, band `#CDC3B6`, charcoal ink `#333231`, muted ink `#6B6763`. Grey-green `#5C6B54` fills the button only, with white text (and the main chart data; see the amendment under Dashboard). Saturated colour is left to photographs.
- **Contrast** (computed with `node`, s91): ink on page / panel / band 10.86 / 9.82 / 7.36; white on grey-green 5.70; grey-green on page 4.83. **Muted ink passes only on the page** (4.76). It fails on the panel (4.30) and the band (3.22), so D3 either darkens it until it passes on the panel or confines it to the page ground.
- **Motif:** none. The folded corner leaves with C.
- **Landing hero:** the taste-skill hero "Navigation on the midline", with the real WhatsApp summary as the proof (composition, not launch copy). *Amended 2026-12-23 (user, s102; applied s110):* that hero needs a full-screen photo, so it is dropped. The page opens with the headline and the weekly WhatsApp message, with no photo, on the same 976 px column as the app. *Amended 2026-12-23 (user, s115), replacing the s102 line:* the page opens with a full-screen video (a still on phones) and the words "Know your real profit" over it, then the owner's problems, with places for photos and film in every main section. **No area of the page is dark,** and neither is any footage behind words; text is ink on light, and the button is the one deep colour. The content is 1312 px wide on desktop. The words and the shot list are in [landing-copy.md](../../design/d6/landing-copy.md).
- **Dashboard:** "achromatic ledger", no sidebar. The chrome holds no colour; money and counts are set in ink; one chart hue marks the screen's main data element; the only other hue is a small signal where a figure changed. *Amended 2026-12-22 (user, s97; applied s98):* the chart hue is the same grey-green `#5C6B54`, so it fills **the button and the main chart data**, and nothing else. Comparison bars and axis lines are stone `#8A7F71` (at least 3:1 on card, page and tile).
- **State colours:** D3's muted earth hues (ochre, brick, graphite, moss; the user's choice in s90), each with a word, an icon and its own border, carry over and are re-audited on the stones.
- **Kept from ADR-0029:** the Design file and FigJam split, the house rules (design.md "No AI slop"), WCAG AA, money via `Intl.NumberFormat` UGX, and "estimate, not tax advice" on every tax figure.

## Options considered
| Option | For | Against |
|---|---|---|
| A, The counter book, in full (chosen) | The user's judgement on the tiles; the calmest, lightest ground for daylight; the real WhatsApp summary is the proof; ink contrast 7.4–10.9:1 | ADR-0029's objections still stand: it may read thin or bookish to a busy trader, and a serif money figure is less punchy at a glance. Muted ink fails AA off the page ground. D3 must be re-valued |
| A, with Bricolage Grotesque for money figures only | Answers the serif-money objection; Bricolage's tabular figures are confirmed (V140) | A two-family pairing no tile has tested; needs a new style tile before D3 |
| Keep C | D3 nearly done | The user prefers A |
| B, Lit exhibits | As in ADR-0029 | As in ADR-0029 (dark page in a bright shop; money line breaks at 44 px) |

## Consequences
- Good: D3 keeps its structure (collections, variable names, scopes, Signal variables, the contrast-audit script), so only values and the font change; D4's choices (Phosphor regular, 1.5 px) don't depend on the direction.
- Bad / accepted risks: D3 is re-done for A; Literata's tabular figures are unconfirmed; the manual tabular-figures step (V141) moves to the Literata Money styles; muted ink needs a fix. The number 0023 is used on two branches for different ADRs (this worktree: visual direction; `b23-auth-otp`: web accounts), so the Stage D ADRs get renumbered at merge.
- What would make us revisit this: owners in the pilot can't read money figures at a glance; Literata has no usable tabular figures and no companion face passes review; or the D-review critique finds the pages thin.

## Verification
- D3: every text pair, the state colours on the stones included, is at least 4.5:1, with a break test; Literata's `tnum` recorded as a fact with its source (V122). *Amended 2026-12-22 (s94, user):* Figma doesn't show Literata's tabular figures (V130), so the lined-up digits are checked by an F01 browser test with `tabular-nums`, not by the D3 screenshot.
- D-review: impeccable critique + accessibility review before Gate D2.
