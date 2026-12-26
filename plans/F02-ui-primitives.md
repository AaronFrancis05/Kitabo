# F02 · UI primitives and the preview route

Status: done

**Request:** "Plan F02 (UI primitives and the preview route). Check first that F01 is on main. Read .claude/rules/design.md, DESIGN.md, the F02 row of docs/context-map.md and design/review/a11y-spec.md. Settle the JavaScript budget first (V234). Stop for approval before building."
**Builds on:** F01 (on `main`, PR #36, `3bfc03a`), D3–D6, D-review · **Gate:** D2 (passed 2026-12-24) · **Branch:** `f02-ui-primitives`

## Goal

Every part that two or more screens share exists in code, looks like its approved Figma part, works by keyboard and screen reader, and can be seen at `/preview`. Shop owners see nothing new yet, except proper "page not found" and "something went wrong" pages. From F03 on, a screen is put together from these parts.

## Out of scope

| Part | Goes with | Why |
|---|---|---|
| `Google button`, `Connect-code card` | F04 | only sign-in and setup use them (F13 reuses the card) |
| `Proof viewer`, the opening move | F07 | needs the proof data and its own URL; F02 gives it the `Sheet` |
| `Question card` | F08 | needs the answer flow |
| Chart parts (page `04 Charts`) | F09 | first used there |
| `Code field` | F15 | admin only |
| WhatsApp parts (page `06`) | — | mock-ups, not app screens |

Also out: any API call, any real data, keeping data for offline use (F05), translation (F13), deploying, and changing Figma (read-only here).

## The JavaScript budget (settle first)

**The problem.** design.md allows about 150 KB of gzipped JavaScript per dashboard page. React and Next take 140.6 KB of it on an empty page (V234). That leaves 9 KB for a screen.

**What I measured** (2026-12-24, production build on this machine; V236–V239):

| | Empty page `/` | `/preview` |
|---|---|---|
| JavaScript, gzipped | 140.6 KB | the same files |
| Lighthouse mobile score | 94 (one run) | 83 and 86 |
| Main thread blocked (TBT) | 290 and 355 ms | 481 to 555 ms |
| Largest block | React and Next starting, about 400 ms | laying out the page, 644 ms |

- Of the 140.6 KB, React DOM is 72 KB and Next's router 47 KB. I found no supported setting that removes either.
- JavaScript doesn't delay the first view: pages arrive as finished HTML. On slow 3G the text shows after 1.6 to 2.3 s, and the JavaScript finishes after 5.3 to 7.0 s.
- The quality bar is Lighthouse ≥ 90. On its scoring curve that allows about 415 ms of blocking when everything else is perfect, so `/` has roughly 60 to 125 ms left.
- **Bytes alone don't protect the bar:** both pages load the same JavaScript, yet `/preview` misses 90 because it is long (196 drawings, 273 KB of HTML).
- One careless import would break any budget: `zod`, as we import it, is 93 KB in a browser, and so is `@kitabo/contracts`, which uses it. `zod/mini` is 4.4 KB; Supabase's sign-in client is 25 KB.

**The rule (approved by the user, 2026-12-24; step 1 records it as ADR-0052):**
1. **Our own JavaScript: at most 20 KB gzipped per dashboard page on first load.** That is the page's JavaScript minus an empty page's, so about 160 KB in all. A browser test fails above it. F02's shell and overlays may use at most 10 KB of the 20.
2. **Lighthouse mobile ≥ 90 stays the real bar,** as the median of 3 runs on the page with a busy shop's data, checked before a screen is closed. It isn't run in CI, where timings vary too much.
3. **The framework's share is recorded, not capped.** An upgrade of Next or React that adds more than 5 KB fails the same test, so someone looks at it.
4. Code needed only after a tap (the sign-in client, a chart's tooltip) loads on that tap and doesn't count towards the first load.

| Option | For | Against |
|---|---|---|
| **A. 20 KB of our own, plus Lighthouse ≥ 90** (chosen, user) | Limits what we control; catches the `/preview` kind of problem too | The total goes to about 160 KB |
| B. Keep 150 KB in all | No document changes | 9 KB must hold the menu, sheets, toasts, filters and forms; every Next upgrade could break it |
| C. Leave Next for something lighter | Saves up to about 100 KB | Redoes F01's CSP and fonts, and ADR-0025's motion is built on React's `ViewTransition` |

## Decisions

**Confirmed by the user (2026-12-24)**
- **D1** The budget above.
- **D2 New dev dependency: `@axe-core/playwright` 4.14.1** (MPL-2.0, exact version; V240). It checks names, roles, labels and contrast on every preview page, and later on every screen. It never ships to users. Strongest rejected option: hand-written checks only, which miss whatever we don't think of.
- **D3 The bottom bar grows from 64 to 68 px on phones,** and its labels lose their side padding below 360 px. This fixes fault 31: at 320 px "Transactions" splits into "Transacti / ons", and "Needs your help" touches the bar's edge. It changes an approved part.
- **D4 "Get help" (fault 11) is a row in the shop menu that opens an email to support** (user). There is no address yet: it waits for the domain (Q51). So the address is an optional public setting, `NEXT_PUBLIC_SUPPORT_EMAIL`, and the row shows only when it is set. `/preview` uses `help@example.invalid`. Never put a personal address in code. The row sits above Sign out, for every role, with the `info` icon; the approved menu has no such row, so show the user its picture at step 8. The same contact later serves F03, F08, F13, F14 and F16.

**Defaults picked**
- **D5 Parts render on the server; the browser gets code only for what must react.** That is `Sheet`, `ConfirmDialog`, `ShopMenu`, `Toast` and `OnlineStatus`. Filters and tabs are links, because their state lives in the URL anyway.
- **D6 Built-in browser parts instead of a component library.** `<dialog>` keeps focus inside, closes on Escape and returns focus; `<details>` folds. One small `Overlay` serves the sheet, the dialog and the shop menu.
- **D7 One HTML for phone and desktop.** CSS moves the pieces, so nothing is sent twice and no row is read twice.
- **D8 `Money` takes what the API sends** (`{ minor: "652000", currency: "UGX" }`, invariant 3) and formats it with `formatMoney`, which gains a "show the plus sign" option. An unknown currency throws rather than guessing its decimals.
- **D9 Money read aloud:** the figure is hidden from screen readers, and hidden text says "minus 45,000 Uganda shillings" (a11y-spec line 7).
- **D10 The amount never gets cut:** names give way first; then the amount may break after "UGX"; then it shrinks to its card (DESIGN.md, Large text).
- **D11 One state type for every data block:** `loading`, `ready`, `empty`, `error` (with when the data was last good). Offline is a page-wide banner beside it, not a fifth state.
- **D12 A toast stays 10 s, and longer while it is touched or focused.** Figma's note says at least 6 s. The same action must also exist elsewhere on the page.
- **D13 Words built into parts** ("Close", "Back to …", "Try again") live in one file, `words.ts`, for F13. Everything else comes in as a prop.
- **D14 Links in long lists don't prefetch,** so opening Transactions doesn't fetch 50 proofs over paid data. The four places do.
- **D15 The error page works without JavaScript.** Next builds its own 500 page in advance, with inline styles and scripts that carry no nonce, so our CSP should block both (V241; step 9 proves it). Ours uses our stylesheet, and "Try again" is a plain link.
- **D16 `/preview` becomes six short pages:** Foundations (F01's page), Controls, Data, States, Overlays, Shell. Each returns 404 without `KITABO_PREVIEW=1`. An extra empty page is the budget's zero point, and a busy list is for the speed test.
- **D17 Lighthouse runs through a pinned `pnpm dlx`,** like the Supabase CLI, not as a dependency. Its own Chrome launcher failed on this machine, so the script starts Chrome through Playwright.

**Decided while building**
- **D18 Payment rows are a list, not a table.** Each row is one link that says everything. The column names on desktop are for the eye only; day headings stay as headings.
- **D19 A sheet and the shop menu block the page on a phone only.** On desktop the page beside them stays usable. The page behind is held still only on touch screens, so no scrollbar jumps.
- **D20 After closing, the focus goes to the opener, else the next row, else the page's title.** A sheet opened by its own address gives it to the title.
- **D21 The payment list has columns only when it is 58 rem wide.** Measured on the list, not the screen, so large text and narrow places get the stacked rows instead of cut names.
- **D22 Accountants have the owner's four places and the staff menu.** Staff have two places.
- **D23 Client code stays small by three habits:** icons are marked so the bundler drops unused ones; the server draws the Offline banner and hands it over; the "Something went wrong" page uses a plain link, because it is sent with every page.
- **D24 The shop menu needs JavaScript.** Everything else in the shell works without it.
- **D25 Shortfall against D15: a crashed page is blank when JavaScript is off.** Next sends an empty body and nothing of ours can fill it (V241); the only way round would hide working pages from the same readers. With JavaScript our page shows. The 404 page and a failed block's "Try again" work without it.
- **D26 At 150,000,000 the lead figure may break after "UGX" in a narrow tile** (allowed by D10).
- **D27 A speed score counts only on mains power.** On battery the same page got 74 instead of 96, so the script prints the computer's speed too.

## Context

- Invariants touched: 3 (money on screen), 7 (words, not percentages), 12 (masked phones shown as they arrive), 14 (`Tax` tiles always carry the estimate label). `apps/web` still holds no secret (2).
- ADRs: 0001 (imports), 0008 §8 (display), 0024 (look), 0025 (motion); new: 0052.
- Docs: DESIGN.md, all of it; design/review/a11y-spec.md "Every screen" and "Names for controls"; report.md faults 11, 31, 35; F01 plan Decisions D12, D13, D16, D17.
- Facts: V36, V37, V48, V131–V134, V146, V147, V234–V241.
- Area rules: `.claude/rules/design.md` (loads with `apps/web/**`).
- Skills: `figma-use`, `figma-design-to-code` (both read this session through the Figma server); `vercel-react-best-practices` and `vercel-composition-patterns` at step 3; `design:accessibility-review` and `web-design-guidelines` at step 10.
- Next 16.5.3 docs, in `apps/web/node_modules/next/dist/docs/app/`: `api-reference/components/link.md`, `api-reference/file-conventions/error.md`, `guides/content-security-policy.md`, `guides/view-transitions.md`.
- Figma `NzSyyzAwgFzot9Ou5fzCCA`; run `create_session` first. **Read live on 2026-12-24:**

| Page | Parts F02 builds (set id, variants) |
|---|---|
| `02 Controls` 36:32 | `Button` 37:162 (24), `Icon button` 37:215 (10), `Text field` 38:299 (7), `Checkbox` 38:390 (7), `Radio` 38:414 (6), `Segment` 38:425 (4), `Segmented control` 38:426 |
| `03 Data` 36:33 | `State badge` 36:85 (5), `Money` 48:106 (20), `Change` 48:116 (3), `Estimate label` 48:117, `Stat tile` 49:93 (4), `Stat group` 49:146 (2), `Category chip` 49:158 (6), `Account chip` 49:191 (8), `Row surface` 50:142 (4), `Day header` 50:143, `Table header` 50:145, `Transaction row` 50:267 (8), `Sheet` 51:193 (2) |
| `05 States` 36:35 | `Empty state` 57:93 (3), `Skeleton` 57:112 (3), `Error panel` 57:113, `Banner` 57:168 (4), `Toast` 204:739 (2), `Confirm dialog` 58:73 |
| `07 Shell` 69:1100 | `Nav` 70:1499 (16), `App bar` 70:1518 (2), `List row` 71:322 (3), `Report line` 71:339 (2) |
| `10 Core` | Shop menu, section 180:9133; large text, frame 209:17325 |

Each part's Figma description holds its behaviour (what it announces, how long it stays, how it moves). Read it with the part.

## Design

- **Principle:** make the platform do the work. Finished HTML, links and built-in elements cost no JavaScript and already work with a keyboard, so each part starts there and adds code only for what is missing.
- **Where:** `apps/web/src/ui/<part>.tsx` with `<part>.module.css`; `words.ts`; `block-state.ts`. Pages in `apps/web/app/preview/`.
- **28 parts:**
  - Controls: Button (a button or a link), IconButton (needs a name to compile), TextField, Checkbox, Radio, SegmentedControl.
  - Data: Money, Change, EstimateLabel, StateBadge, Chip (category and wallet), StatGroup with its tiles, DayHeader, TransactionRow, ListRow, ReportLine, Disclosure ("Technical details", folded wallets).
  - States: EmptyState, Skeleton, ErrorPanel, Banner, Toast.
  - Overlays: Sheet, ConfirmDialog.
  - Shell: Nav, AppBar, ShopMenu, PageFrame (skip link, `header`, `nav`, `main`, one `h1`).
  - Not counted: RowSurface and Overlay (inside other parts), OnlineStatus (shows the Offline banner).
- **Rules a type can hold, a type holds:** a tax tile can't be made without its estimate label; an IconButton can't be made without a name; a badge takes a state, never a percentage; an error block must say what failed.
- **Motion** (DESIGN.md table): press, state change, sheet, dialog, menu, toast. Hover only where there is a mouse. Each part carries its own reduced-motion version (F01 D16).
- **Accessibility:** a11y-spec "Every screen" lines 1–8 and 10 become browser tests here. Line 9 (Luganda) is F13's.
- **Failure modes:** without JavaScript, links, folds and forms still work, and a sheet that has its own URL still shows its content. If a script fails to load, nothing on the page is hidden behind it. An error in one block shows `ErrorPanel` there, and the rest of the page keeps working.

## Cost

AI: USD 0. WhatsApp sends: 0. Figma: read-only. New runtime dependencies: none. New dev dependency: one (D2). `pnpm dlx` downloads Lighthouse once; it took several minutes on this connection.

## Steps

- [x] 1. ADR-0052 and its index row; the budget line in design.md, PRODUCT.md and BUILD_PLAN (check: no living document still gives 150 KB as the limit; history and old ADRs stay as they are)
- [x] 2. Preview pages, the empty page, the budget test and the axe check (check: every `/preview/*` page is 404 without the flag; the test prints each page's own JavaScript; **break:** import `zod` into a browser part → the budget test fails → restore)
- [x] 3. Controls (check: each variant matches Figma at 390 px; Tab reaches all; every target ≥ 44 × 44; an error is tied to its field; axe 0) **✓** `controls.spec.ts`; axe 0 at 390 and 1280.
- [x] 4. Money, Change, EstimateLabel, StateBadge, Chip, StatGroup (check: the strings equal `design/d5/strings.json`; "UGX 150,000,000" fits 296 px; spoken text as in D9; a tax tile without its label doesn't compile) **✓** `money.test.ts`, `display.test.ts`, `types.check.tsx` (typecheck), `data.spec.ts`.
- [x] 5. Rows: DayHeader, TransactionRow, ListRow, ReportLine, Disclosure (check: phone and wide from one HTML; longest name + 9 digits at 360 px, amount whole; one link per row; one status mark at most) **✓** `data.spec.ts`, at 360 px and wide.
- [x] 6. States and `OnlineStatus` (check: skeleton blocks have the size of the real part, so nothing shifts; offline and back online are each announced once) **✓** `states.spec.ts`.
- [x] 7. Sheet, ConfirmDialog, Toast (check: focus goes to the title, or to "Keep it" in a dialog; stays inside; Escape and Close shut it; focus returns to the opener, or to the next row if that is gone; the toast waits while focused; reduced motion) **✓** `overlays.spec.ts`; the page adds 4.7 KB.
- [x] 8. Shell: Nav, AppBar, ShopMenu, PageFrame (check: owner, staff and accountant sets; "Get help" shows only with an address set; counts read as "Needs your help, 3 items"; a focused row is never under a bar; no split word at 320 px) **✓** `shell.spec.ts` 17 passed; Get help pictures in design/f02.
- [x] 9. `not-found`, `error`, `global-error` (check: a preview page that throws shows our page with 0 CSP errors and a working "Try again", also with JavaScript off) **✓** `errors.spec.ts`. With JavaScript off a crashed page stays blank (D25).
- [x] 10. Stress and comparison (check: 320, 360, 390 and 1280 px, text at 200%, wider text spacing, labels 40% longer: no sideways scroll except filter chips, no cut amount; screenshots beside the Figma frames, differences listed and fixed) **✓** `stress.spec.ts` 6 of 6 after 9 fixes; pictures in design/f02.
- [x] 11. Speed: `scripts/lighthouse.mjs` and a busy list of 50 rows inside the shell (check: median of 3 ≥ 90; if not, shorten layout work first, for example with `content-visibility`, then the page length) **✓** `node scripts/lighthouse.mjs preview/busy`: 97, 96, 86, median 96, on mains power.
- [x] 12. Break tests, full checks, close-out

## Files

- Create: `apps/web/src/ui/**`, `apps/web/app/preview/{controls,data,states,overlays,shell,empty,busy}/page.tsx`, `apps/web/app/{error,global-error}.tsx`, `apps/web/e2e/{budget,controls,data,states,overlays,shell,errors}.spec.ts`, `apps/web/test/*.test.ts`, `scripts/lighthouse.mjs`, `docs/adr/0052-page-speed-budget.md`, `design/f02/*.png`.
- Change: `packages/domain/src/display.ts` and its test (plus sign), `apps/web/app/{not-found.tsx,globals.css,preview/*}`, `apps/web/src/env.ts` and its test, `playwright.config.ts`, `apps/web/e2e/{preview,security}.spec.ts`, `vitest.config.ts` (if a test needs `.tsx`), `package.json`, `pnpm-lock.yaml`, docs at close-out.

## Acceptance criteria

- WHEN a page sends more than 20 KB of our own JavaScript on first load THEN the browser tests fail.
- WHEN an amount has 9 digits, the name is the longest and the phone is 360 px wide THEN the amount shows whole.
- WHEN a sheet opens THEN focus is inside it, and WHEN it closes THEN focus is back where it was.
- WHEN a control shows only an icon THEN it has a name.
- WHEN a tax figure is shown THEN "Estimate, not tax advice" is with it.
- WHEN the phone goes offline THEN the page says so once and keeps showing what it had.
- WHEN the reader asks for reduced motion THEN nothing slides.
- WHEN a page crashes THEN the reader sees plain words and a link that works without JavaScript.

## Verification

- Run side by side where they don't share anything: `pnpm lint`, `pnpm typecheck`; then `pnpm test`; then `pnpm test:web`. All pass. (F01: two older tests time out when `pnpm test` runs beside the other two.)
- Lighthouse on the busy list: median ≥ 90.
- **Breaks, each restored after:** (a) step 2's `zod` import → budget test fails; (b) remove the name from an icon button in the built page → axe fails; (c) let the amount shrink before the name → the 360 px test fails; (d) drop the focus return → the overlay test fails; (e) format money through `Number` → a test with an amount above 2^53 fails (invariant 3).

## Risks and open questions

- **The speed figures are from one laptop and few runs,** and they vary (`/`: 290 and 355 ms). Step 11 uses the median of 3. A real cheap phone is still untested.
- 20 KB is my judgement from about 60 to 125 ms of room, not a measured limit. Step 2 prints real sizes, and ADR-0052 says when to revisit it.
- F04 decides whether the browser or our web server calls the API; the parts don't depend on it.
- Fault 35 (small grey text in sunlight) needs your eyes: open `/preview` on a cheap phone outdoors once F02 is built.
- Chrome only, as in F01. Safari's `<dialog>` and font behaviour aren't checked.
- The Figma server failed to load at the start of this session, then came back. If it is down while building, steps 3–8 wait for it.

## Progress

2026-12-24 · session 206 · F01 confirmed on `main`; library read live from Figma; budget measured; plan written. Approved by the user, to be built in a fresh session; no code written.
2026-12-24 · session 207 · steps 1–12 built, one commit each; merged in PR #37.

## Result

**Shipped:** the 28 parts in `apps/web/src/ui`, the six `/preview` pages plus an empty, a busy and a crashing one, our own "not found" and "something went wrong" pages, the budget, axe and stress tests, and `scripts/lighthouse.mjs`.

**Evidence** (2026-12-24, final build)
- `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm test` 132 files, 2,660 passed.
- `pnpm test:web`: 103 passed (2.0 min, 3 workers). axe finds nothing on the six pages at 390 and 1280 px.
- Our own JavaScript per page, of 20 KB allowed: Foundations, Controls and Data 0.0; States 1.0; Shell and the busy list 3.6; Overlays 4.7. Next and React: 142.6 KB (140.6 in F01).
- Lighthouse mobile on 50 payments in the shell, mains power: 97, 96, 86 (median 96); on the final build 90, 94, 91 (median 91). On battery: 74, 74, 76.
- Beside Figma: [controls](../design/f02/controls.png), [data](../design/f02/data.png), [states](../design/f02/states.png), [shell](../design/f02/shell.png), [shop menu with Get help](../design/f02/shop-menu.png), [200% text](../design/f02/large-text.png).
- Breaks, all restored: `zod` in a browser part → 34.6 KB, budget fails; an icon button without its name → axe fails; a name that won't give way → the 360 and 390 px tests fail; no focus return → "the row that opened it is gone" fails; money through `Number` → …992 for …993, fails (invariant 3); a tax tile without its label → fails (invariant 14). The new "nothing shows over the bars" test failed on the build that had the fault.

**Not met:** "a page that crashes shows a link that works without JavaScript" (D25). With JavaScript it does.

**Not checked:** a real cheap phone, sunlight (fault 35), a real screen reader, Safari and Firefox. Contrast and names are checked by axe only.

## What we learned

- Pictures found what 96 passing tests missed: rows showing through the bottom bar on child pages. It has a test now.
- A grid track or flex item without `min-width: 0` or `minmax(0, 1fr)` caused four of the nine faults: one long word widens the page.
- Large text needs a rule measured in rem on the part itself. A screen-width rule kept the desktop columns and cut names to "Mil / k…".
- The speed margin is thin: 1 to 6 points over 90 with 50 rows. If F05 or F06 falls below, try `content-visibility` on the days first, then a shorter page.
- A script that waits on a child process with `spawnSync` stops Playwright too, and the new tab dies ("Target closed").

## Next session

"Plan F04 (sign-in). F02 is done on branch f02-ui-primitives; check first that it is on main. Read .claude/rules/design.md, DESIGN.md, the F04 row of docs/context-map.md, the F02 plan's Decisions and the parts in apps/web/src/ui. Settle first whether the browser or our web server calls the API. Stop for approval before building."
