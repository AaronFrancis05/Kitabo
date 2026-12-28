---
name: Kitabo
description: Real profit, with no typing. Books, a tax estimate and a loan pack from what a Kampala shop already has.
colors:
  bg-page: "#EEECEA"
  bg-card: "#F7F6F4"
  bg-tile: "#E4E1DD"
  bg-field: "#CDC3B6"
  bg-inverse: "#333231"
  text-primary: "#333231"
  text-secondary: "#64615D"
  text-on-inverse: "#EEECEA"
  action-primary: "#5C6B54"
  action-primary-hover: "#4B5744"
  action-primary-pressed: "#3A4335"
  action-on-primary: "#FFFFFF"
  action-disabled-bg: "#E4E1DD"
  action-disabled-fg: "#64615D"
  border-strong: "#333231"
  border-subtle: "#CDC3B6"
  chart-main: "#5C6B54"
  chart-comparison: "#8A7F71"
  state-match-fg: "#1F5B38"
  state-match-bg: "#DAE9DC"
  state-review-fg: "#7A4A06"
  state-review-bg: "#F6E4BC"
  state-error-fg: "#9A2A1C"
  state-error-bg: "#F6DCD4"
  state-offline-fg: "#4A4234"
  state-offline-bg: "#E4DFD5"
typography:
  display-xl: { fontFamily: "Literata", fontSize: "64px", fontWeight: 500, lineHeight: "68px", letterSpacing: "-0.02em" }
  display-l: { fontFamily: "Literata", fontSize: "48px", fontWeight: 500, lineHeight: "52px", letterSpacing: "-0.02em" }
  heading-l: { fontFamily: "Literata", fontSize: "28px", fontWeight: 500, lineHeight: "36px", letterSpacing: "-0.01em" }
  heading-m: { fontFamily: "Literata", fontSize: "22px", fontWeight: 500, lineHeight: "30px", letterSpacing: "-0.01em" }
  heading-s: { fontFamily: "Literata", fontSize: "18px", fontWeight: 500, lineHeight: "26px" }
  body-l: { fontFamily: "Literata", fontSize: "18px", fontWeight: 400, lineHeight: "28px" }
  body-m: { fontFamily: "Literata", fontSize: "16px", fontWeight: 400, lineHeight: "26px" }
  body-s: { fontFamily: "Literata", fontSize: "14px", fontWeight: 400, lineHeight: "22px" }
  label-m: { fontFamily: "Literata", fontSize: "14px", fontWeight: 600, lineHeight: "20px" }
  caption: { fontFamily: "Literata", fontSize: "13px", fontWeight: 400, lineHeight: "20px" }
  money-xl: { fontFamily: "Literata", fontSize: "36px", fontWeight: 600, lineHeight: "44px", letterSpacing: "-0.02em", fontFeature: "tnum" }
  money-l: { fontFamily: "Literata", fontSize: "24px", fontWeight: 600, lineHeight: "32px", letterSpacing: "-0.01em", fontFeature: "tnum" }
  money-m: { fontFamily: "Literata", fontSize: "16px", fontWeight: 600, lineHeight: "24px", fontFeature: "tnum" }
  money-s: { fontFamily: "Literata", fontSize: "14px", fontWeight: 600, lineHeight: "20px", fontFeature: "tnum" }
rounded:
  sm: "2px"
  md: "4px"
  lg: "8px"
  xl: "12px"
  full: "999px"
spacing: { "1": "4px", "2": "8px", "3": "12px", "4": "16px", "5": "20px", "6": "24px", "8": "32px", "10": "40px", "12": "48px", "16": "64px", "20": "80px" }
components:
  button-primary: { backgroundColor: "{colors.action-primary}", textColor: "{colors.action-on-primary}", rounded: "{rounded.md}", height: "44px" }
  button-primary-hover: { backgroundColor: "{colors.action-primary-hover}" }
  button-disabled: { backgroundColor: "{colors.action-disabled-bg}", textColor: "{colors.action-disabled-fg}" }
---

# Design System: Kitabo

> **Source of truth: the Figma file** [Kitabo — Design](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA). The values above are a copy, read from it on 2026-12-22 (s99), for tools that can't open Figma. If they differ, Figma wins and this file gets fixed. F01 will generate the code tokens from Figma, not from here. Decisions: ADR-0024 (look) and ADR-0025 (motion). Users and voice: PRODUCT.md.

## Overview
**The counter book.** A calm, well-kept ledger read in daylight on a cheap phone. The screen is stone and ink. Colour appears only where it means something: the one main button, the main chart data, and a state that has a word beside it.

The one thing to remember about Kitabo is that **every number opens to its proof**. It is the signature interaction, so it gets the best motion and the most careful layout. Everything else stays quiet and familiar.

## Colors
- Grey-green fills the main button and the main chart data, and nothing else. Selection uses ink.
- In a chart, the comparison series is a hollow bar with a grey edge: the grey and the grey-green are too close to tell apart by colour alone (s101).
- `bg-field` (the band) marks the matched line in a proof and a pressed control. Only `text-primary` is allowed on it.
- State colours always come with a word, an icon and a border.
- A change is coloured by whether it is **good or bad for the owner, not up or down**. Profit and money in: more is good, less is bad. Money out: always neutral, because buying more stock isn't bad news.

## Typography
- Literata only. Sentence case everywhere, including buttons and headings.
- **One lead figure per screen,** in `money-xl` (36). The figures beside it use `money-l` (24). Rows use `money-m`.
- In the app, no money figure is larger than 36: "UGX 150,000,000" is then 290 px wide and fits a card on a 360 px phone (296 px, V134). The landing page uses the Display styles for large text.
- Every money figure uses `font-variant-numeric: tabular-nums` and is right-aligned in columns.
- **Large text (200%,** [drawn once](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=209-17325)**):** money is never cut. The amount may break after "UGX", and shrinks only if it still doesn't fit. Rows stack (who, amount, details, badge), names show in full, buttons take the full width, and the four places sit two by two.
- Beside "about", tax is shown to the nearest UGX 1,000. The working keeps the exact figures, and shows both sums when it claims a saving.

## Layout
- Design at 360 and 390 px first, then 1280. Page margin on a phone: 16.
- **Each screen answers one question,** and its biggest element is the answer (table below).
- Figures that belong together sit in one container split by hairlines. No separate tinted tile for each.
- Lists on a phone use two-line rows: who and the amount on line 1, the details in grey on line 2. Fields move to line 2; they are never dropped.
- Above a list there is at most one row of filters, so the first item shows without scrolling.
- Test every part with the longest name, a 9-digit amount, and labels 40% longer (a rule of thumb for Luganda until F13's real copy).

| Screen | The question it answers |
|---|---|
| Home | What did I really earn this week? |
| Transactions | Where did the money come from and go? |
| Transaction and proof | How does Kitabo know this? |
| Needs your help | What does Kitabo need from me? |
| Reports | How did the month go? |
| Tax | About how much tax might I owe, and what do my records save me? |
| Loan pack | What will the lender see, and until when? |
| Lender page | Can I trust these books? |

## Shell
The frame round every signed-in screen (Figma page [`07 Shell`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=69-1103); drawn in D6).

| Part | Phone (360, 390) | Desktop (1280) |
|---|---|---|
| Top | `App bar`, 56 high. The shop name opens the shop menu. On a child page: Back and the title | `Nav`, 64 high: Kitabo, the places, the shop menu |
| Places | `Nav` at the bottom, 64 high plus the safe area: icon and label | The same places in the top bar. No sidebar |
| Content | One column, margin 16 | One 976 column, centred |
| Proof, filters, changing an answer | `Sheet` from the bottom, 796 high at most, then it scrolls | `Sheet` 480 wide at the right |

- **Four places:** Home, Transactions, Needs your help (with its count), Reports. The current one is in ink with a 2 px line above it on a phone, below it on desktop. Tax and Loan pack open from Reports.
- **Shop menu** ([drawn](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=180-9133) in s116): owners see Team, Billing, Settings, Sign out; staff and accountants see Settings, Sign out. Their [Settings](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=185-9499) hold only what is theirs: their number (staff only; an accountant can't connect one, ADR-0023 §4), language, terms, and Delete my account. A `Sheet` with the shop's name on a phone; on desktop a 360 px menu, 4 px under the shop name (radius 8, `Elevation/2`), with the button pressed while it is open. Escape or a click outside closes it, and focus goes back to the shop name.
- **Staff** land on Transactions and have two places: Transactions and Needs your help. They see no profit, report, tax or loan pack.
- **Outside the shell:** sign-in and setup, the lender's page, the landing page. The lender never sees app navigation.
- **States with no frame of their own** use another screen's: Settings and Billing use Team's Loading, Error and Offline. The proof when offline uses "Couldn't load" under the `Offline` banner. The lender's page loads like Loan pack's Loading, and offline it shows "Couldn't load". Admin uses Team's three.

## Elevation & Depth
Cards are flat: one stone on another, with a thin border where they need an edge. Shadows belong only to what floats: a sheet, a dialog, a menu, a toast.

## Shapes
Controls and cards 4, overlays 8 to 12, loading blocks and small swatches 2. Pills only for state badges and chips.

## Components
- **Logo** (`ui/logo.tsx`, from `assets/brand/kitabo-logo.svg`): `Logo` is the symbol beside the name, 32 px high in a bar and 48 px in the landing page's footer; `LogoMark` is the symbol alone. Never redraw, recolour or stretch it. The icons in `apps/web/app` are the symbol on `bg-page`.
- Every control is at least 44 × 44, with default, hover, pressed, focus, disabled and loading states.
- One status mark per row. A confirmed row carries none.
- **What opens shows it.** Every payment row ends in the small right arrow, and main figures have "See these payments" under them. What folds open in place has a down arrow.
- When all is well, say it quietly: a tick and one line, not a badge. A badge looks like a button.
- Every chart has a "See the numbers" row that opens its table ([phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=207-878)), and pointing at a month shows its figures ([desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=207-1382)).
- Reports has previous and next arrows beside the month; next is off on the current month. On a phone, "All wallets" is open and MTN, Airtel and Cash are folded.
- After an answer, a `Toast` says what was saved, with Undo ([drawn](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=205-670)).
- A form error sits under its field, in words that say what to do ([drawn](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=205-42); sentences for every field in the [accessibility spec](design/review/a11y-spec.md)).
- A missing value is a grey dash. A real zero is written "UGX 0" in grey.
- Loading keeps the final layout, with flat blocks at the real sizes. No shimmer.
- An error appears inside the block that failed. It says what failed and what to do next, and shows when the data was last good.
- Deleting data and revoking access ask for confirmation first.

## Motion
Durations and curves are the Figma `Motion` variables. Animate only `transform`, `opacity`, `clip-path` and colour.

| Moment | What happens | Tokens | With reduced motion |
|---|---|---|---|
| **A number opens into its proof** (signature) | The tapped amount travels to the top of the proof while the sheet rises. Then the band wipes across the matched line | `open` + `ease/move` for the amount, `open` + `ease/out` for the sheet, then `state` for the band | Cross-fade; the band is already there |
| Closing the proof | The same in reverse, from the Close button. Browser Back closes it at once (V132) | `close` + `ease/out` | Cross-fade |
| Press | Background colour only | `press` | Same |
| Hover | Colours only, and only for a mouse. Over a photo, a button's own colour gets stronger, never dark | `state`; `open` over a photo | Same |
| Segment, checkbox, "Technical details", Connect card status | A short fade in place | `state` | Same |
| Loading to data | The blocks fade into the values, and nothing shifts | `state` | Same |
| An answered item leaves the list | It fades, and the items below move up | `state` + `ease/move` | It fades; the rest jump into place |
| Loading icon | Turns at a constant speed | `spin`, linear | Stays still; the words carry it ("Sending…") |

- **Money never counts up or rolls.** Charts have no entrance animation. Nothing animates when a screen first loads.
- A tap during an animation must work.
- Landing page (ADR-0055): the first screen arrives in CSS. From the visitor's first move, headings rise line by line from behind a mask and texts follow (Motion), each photo opens from the side that suits its place, then drifts with the scroll, and the wide one grows from a window to its full width (GSAP), the wheel glides (Lenis), and the mouse ripples the first photo, never a face (Three.js). The band in the proof example stays the CSS scene of the signature idea. The page is complete without any of it, and with reduced motion or data saving nothing is fetched. The background video pauses with a button and stays off on phones and with reduced motion. No area of the page is dark (ADR-0024).

## Do's and Don'ts
- Do show the source beside the claim. Don't add trust badges, invented numbers or made-up customers.
- Do use the owner's words ("You earned"). Don't use "Net profit", "KPI" or "Reconciled" at first read.
- Do label every tax figure "Estimate, not tax advice".
- Don't use greetings, emoji, icons in coloured circles, small trend lines inside stat tiles, percentage-change pills, zebra tables or gradient charts.
- Don't put a chip on every row, a card inside a card, or a small label above a heading.
