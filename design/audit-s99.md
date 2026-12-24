# Frontend design audit (s99, 2026-12-22)

**Scope:** the Figma system (D3–D5 steps 1–5), the plans for D5–F16, and every installed design skill. No frontend code exists yet (Gate D2), so nothing here was tested in a browser.
**Method:** live reads and measurements in Figma, review screenshots, impeccable (Operate mode), design-taste-frontend (`app-screens.md`, `motion.md`), production-frontend-design, Vercel's Web Interface Guidelines (V135) and Next 16.5.3's bundled docs (V132).

## Verdict
The base is strong: every value is bound to a token, contrast is computed, states never rely on colour alone, and the sample data adds up. It had three gaps. Nothing said how the product moves. A few parts would have failed on real phones and real amounts. And over ten design skills were installed with no rule for which one wins.

## Findings
| # | Severity | Finding | Evidence | Status |
|---|---|---|---|---|
| 1 | High | The largest money style doesn't fit a phone card | "UGX 32,804,500" (our own sample) is 358 px wide at 48; the card has 326 (V134) | Fixed: XL 36, L 24 (user) |
| 2 | High | No motion decision, tokens or reduced-motion rule anywhere | No match in BUILD_PLAN, context map, design.md or plans | Fixed: ADR-0025, 7 `Motion` variables, DESIGN.md |
| 3 | High | `Change` coloured "more" green even for money out | `strings.json`: "UGX 11,000 more than last week" on Money out | In plan, step 6: Good / Bad / Neutral |
| 4 | High | The proof viewer had no loading or failed state, though its image comes through a link that lasts 60 s (SEC-30) | D5 plan, step 9 | In plan, step 9: 2 more variants |
| 5 | Medium | Disabled buttons looked heavier than live ones, and used the same colour as pressed | Fill against card 1.61 : 1; disabled text 3.54 | Fixed: 1.21 and 4.73 |
| 6 | Medium | Transaction rows had no hover, pressed or focus state, though they are the main thing to tap | D5 plan, step 8 | In plan: nested `Row surface` |
| 7 | Medium | Rows held two chips, a badge and an icon each; too busy to scan | D5 plan, step 8 | In plan: grey text on line 2, one mark at most |
| 8 | Medium | Stat tiles as separate tinted boxes, all the same size: the most recognisable "generated dashboard" look | ADR-0024's style file also bans tinted tiles | In plan: `Stat group`, one lead figure |
| 9 | Medium | No DESIGN.md, so every design skill starts without the system | `impeccable context`: `designStatus: missing` | Fixed |
| 10 | Medium | Skills give conflicting orders (GSAP, shadcn, Title Case, at least 8 moving elements) | Their SKILL.md files | Fixed: skills by step, in design.md |
| 11 | Low | No confirm dialog, toast or shared sheet planned, though "Delete my data" and revoking need one | D5 inventory | In plan, steps 9 and 11 |
| 12 | Low | The focus ring touches the checkbox and radio box | `checkbox-disabled-s99.png` | In plan, step 13 |
| 13 | Low | The Foundations header still said grey-green is for the button only | Node 4:6 | Fixed |

## For D6
- Start each screen from its one question (DESIGN.md) with impeccable `shape`, and draw the phone first.
- **Open: phone navigation.** The dealt style folds the links into a menu. For owners who switch between the same few places, a bottom bar with four labelled destinations (Home, Transactions, Needs your help, Reports) is easier to find. Recommended: the bottom bar. The user decides in D6.
- Draw each screen for a new shop with one statement as well as for a busy one.

## For Stage F
- Show an answer to a "Needs your help" item at once, then confirm it with the server; put it back with a reason if that fails.
- Check each finished screen with the list in design.md, then record the opening move on a slow phone profile (F07).

## Not verified
- How the motion feels: no prototype yet (D7), no browser (F07).
- Tabular digits in a browser (F01), so the widths in V134 may shift a little.
- The "labels 40% longer" test is a rule of thumb, not a measurement of Luganda.
