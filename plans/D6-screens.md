# D6 · Screens

Status: done (approved by the user, s103; steps 1–2 built s103, 3–4 s104, 5–6 s105, 7–9 s106, 10–11 s107, 12–13 s108, 14 s110, 15 s112)

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Plan D6 (screens) in the worktree .claude/worktrees/d1-research-moodboard. D5 is done (s101): Figma file NzSyyzAwgFzot9Ou5fzCCA, pages 02–06, sample data in design/d5/strings.json. Read .claude/rules/design.md, DESIGN.md, design/audit-s99.md ("For D6") and the D5 plan's Result first. Write the plan and stop for approval." (s102)
**Builds on:** D3 foundations, D4 icons, D5 components, ADR-0024, ADR-0025 · **Gate:** none to start; D6 + D7 + D-review lead to Gate D2, which still blocks all `apps/web` code · **Branch:** worktree `d1-research-moodboard`, like D1–D5 (nothing committed yet)

## Goal
Every screen of Kitabo exists in Figma, so the user can approve the product before any frontend code. An owner sees what they earned, opens any number to its proof, answers what Kitabo is unsure about, reads the month and the tax estimate, and shares a loan pack that expires. A lender sees the shared page. The operator sees the admin pages. A visitor sees the landing page. Each screen is drawn for a busy shop **and** a new shop, with its loading, error and offline states, from D5 parts and one dataset that adds up.

## Out of scope
- Clickable prototypes and motion, the WhatsApp flows and the Monday template: D7.
- The impeccable critique, the full accessibility review and Gate D2: D-review.
- Any code: F01–F16. Luganda screens: F13, after a native speaker's review (D6 only tests labels 40% longer).
- The loan-pack and P&L **PDF** layouts: B25, B26. D6 draws the screens around them.
- Prices, trial length and grace days: undecided (Q12, Q18). No frame invents one.

## Decisions
**User (s102)**
- **Phone navigation = a bottom bar with four places:** Home, Transactions, Needs your help (with a count), Reports. Tax and Loan pack open from Reports. Team, Billing, Settings and Sign out open from the shop name at the top.
- **Top of the landing page = headline + the real WhatsApp summary, no photo**, as on the tile chosen in s91. At most one licensed photo of a trader may sit lower down. This drops the dealt "Navigation on the midline" hero, which needs a full-screen photo; step 14 records it as a dated amendment to ADR-0024.
- **Check-in after the four core screens** (step 7), then again at the end.

**Defaults (say so if you disagree)**
- **Desktop = a top bar, no sidebar** (ADR-0024), with the same four places plus the shop menu, over one 976 px column (the width of D5's `Stat group` and table).
- **Sign-in is seven small screens, not one,** because accounts start on the web (ADR-0023 *web accounts*, branch `b23-auth-otp`): sign in, create account, check your email, reset password, new password, set up shop, connect WhatsApp. flows.md §4 (phone OTP) is out of date here.
- **The landing button says "Create your account",** not the tile's "Start in WhatsApp": an unknown number only gets a sign-up link (same ADR).
- **Week labels name their dates.** The sample is viewed on Mon 21 Dec, so "more than last week" would be wrong for 14–20 Dec. Home says "14 Dec to 20 Dec" and "UGX 30,000 more than the week before".
- **A week with a loss says so in words:** the label becomes "Your costs were more than your sales" (changed by the user on 2026-12-24; it was "More went out than came in") with the plain amount, in ink, never "You earned -UGX 81,000". This matters for new shops: our own sample's MTN statement alone gives in UGX 375,000, out UGX 456,000 for the last week, because cash sales aren't in the books yet. The line below says "This counts MTN only. Add your cash sales to see what you really earned." (Q62)
- **The web asks in the bot's exact words** ("I think it's a sale (Sales). Is that right?" with Yes / No, change / Not mine), taken from `questionMessage`. All open items show at once on the web; WhatsApp keeps one at a time. The buttons are Secondary, so a list never has a column of green buttons.
- **Staff see no profit.** domain.md §2 gives staff no reports, and Home shows profit. So staff land on Transactions, and their bar has two places: Transactions and Needs your help.
- **Reports opens on the current month so far** ("December, up to the 20th"), and says which items aren't counted yet.
- **While the tax rules are unverified (Q1), the Tax screen says so:** "Kitabo hasn't checked these rates with URA yet." It goes away when `rules_verified` is true.
- **Loan pack shows where the figures come from** (SEC-40). In the sample, 37% of the last four weeks' sales come from statements and 63% from the owner's own voice notes. The screen says this plainly.
- **Admin is desktop only** (1280): one operator, never a phone task.
- **Two new icons, `chart-bar` and `chat-text`,** from Phosphor regular like the rest of D4. Reports has no icon for the bar, and text messages have had none since s100. No Figma AI calls.
- **This plan's screen table is the design brief** that impeccable `shape` asks for. Approving the plan approves the briefs, so there's no extra stop per screen.

## Context
- Invariants touched (none in code; the frames must not promise what the code may not do): #3 (money strings), #5 (proof), #6 (transfers), #7 (words, not scores), #9 (state names), #12 (masked phones), #14 (tax label).
- ADRs: 0024, 0025; ADR-0019 (review questions); ADR-0023 *web accounts + Connect* in the **main** checkout, `docs/adr/0023-web-accounts-connect-whatsapp.md`, Decision §1–5 (the number clashes with this worktree's 0023 until merge). Setup fields: `packages/contracts/src/account.ts` in the main checkout.
- Doc sections: PRODUCT.md; DESIGN.md (whole); design/audit-s99.md "For D6"; flo §3, §6, §10, §12, §13; dom §2, §5, §6, §8, §10–13; thr SEC-30, 31, 37–42.
- Facts and questions: V36, V37, V90, V130, V131, V134; Q1–Q3, Q12, Q15, Q16, Q18, Q51; new Q62, Q63.
- Area rules to read by hand: `.claude/rules/design.md` (this worktree's version, not the main checkout's).
- Skills: every `use_figma` call needs `figma-use`, plus `figma-generate-design` for screens or `figma-generate-library` for step 2. App screens are checked against design-taste-frontend `references/app-screens.md` §5, §7, §11, §12. Landing: design-taste-frontend `SKILL.md` steps 5–6 and House rules, `references/copy.md`, and the six `sections` in `.taste-skill/quiet-instrument/direction.json`.
- Figma parts (read live, s102): 7 pages, 124 variables, 0 screens.
  - `02 Controls`: Button 37:162, Icon button 37:215, Text field 38:299, Code field 38:363, Checkbox 38:390, Radio 38:414, Segmented control 38:426, Google button 38:467, Connect-code card 39:364.
  - `03 Data`: State badge 36:85, Money 48:106, Change 48:116, Estimate label 48:117, Stat tile 49:93, Stat group 49:146, Category chip 49:158, Account chip 49:191, Row surface 50:142, Day header 50:143, Table header 50:145, Transaction row 50:267, Sheet 51:193, Proof viewer 51:562.
  - `04 Charts`: Bar 55:46, Y tick 55:47, X label 55:49, Gridline 55:53, Legend item 55:60, Tooltip 55:61.
  - `05 States`: Empty state 57:93, Skeleton 57:112, Error panel 57:113, Banner 57:168, Toast 58:69, Confirm dialog 58:73. `06 WhatsApp`: Bubble 59:360, Reply buttons 59:230, Date divider 59:211, Chat frame 59:362.
- Script lessons: D5 plan, Progress, "For the next scripts" (s98, s100) and "What we learned".

## Design
**Principle:** a screen is one question and its answer. Compose it only from library parts, fill it only from the dataset, and let a script prove both.

### Shell
| Part | Phone (390) | Desktop (1280) |
|---|---|---|
| Top | `App bar`, 56 high: the shop name opens the shop menu; on a child page, Back + title | `Nav` top bar, 64 high: Kitabo, four places, shop menu |
| Places | `Nav` bottom bar, 64 high + safe area, icon + label, the current one in ink with a 2 px mark, count beside Needs your help | the same four places, in the top bar |
| Content | margin 16, one column | one 976 column, centred |
| Proof, filters, change answer, shop menu | `Sheet` Phone, from the bottom | `Sheet` Wide (480) at the right; menus under their button |

Phone frames show the full content height, with a guide at 844 (the first screen).

### New parts (step 2, page `07 Shell`; two icons on `01 Icons`)
| Component | Variants |
|---|---|
| `Nav` | Layout = Phone, Wide × Set = Home, Transactions, Help, Reports, None, Staff transactions, Staff help, Staff none (16) |
| `App bar` | Kind = Root, Child (2) |
| `Question card` | State = Asking, Saving, Saved, Couldn't save (4) |
| `List row` | Kind = Link, Value, Status (3), on `Row surface`; menus, settings, team, share links, admin |
| `Report line` | Kind = Line, Total (2), label + right-aligned `Money` |
| `Icon/chart-bar`, `Icon/chat-text` | Size = 16, 20, 24 (3 each) |

A screen that needs any other new part stops and asks.

### Screens (115 frames; 110 planned, plus Delete account, user s109, and the shop menu, user s116)
P = 390, W = 1280, S = 360 stress (longest name, UGX 150,000,000, labels 40% longer). **Std** = Loading, Error, Offline at P. "New shop" = one MTN statement and nothing else.

| Page | Screen | Its answer, in order | Main action | Frames |
|---|---|---|---|---|
| `10 Core` | **Home** | You earned UGX 652,000 → in and out → "3 items still need your answer (UGX 143,000)" → which statements balance → last 5 transactions | Answer the items | Busy P W · New shop · Nothing yet · Std · S = **8** |
| | **Transactions** | rows by day; one row of filters (wallet, more filters) and search | Open a row's proof | Busy P W · Filters · New shop · Nothing yet · Nothing matches · Staff · Std · S = **11** |
| | **Transaction and proof** | the amount → the source line → what Kitabo checked → category, with "Change" | Change or confirm | Statement P W · Needs your help · Two sources · Loading · Couldn't load · S = **7** |
| | **Needs your help** | the questions, oldest first, each with "See the proof" | Yes / No, change / Not mine | Busy P W · Change answer · Rule offer · Statement doesn't add up · New shop · All done · Std · S = **11** |
| | **Shop menu** (s116) | what this person can open | Open a row | Owner P W · Staff P W = **4** |
| `11 Account` | **Sign in, sign up, setup, connect** | one job per screen; Google first, then email | the one primary button | Sign in P W + wrong password · Create P W · Check email · Reset · New password · Set up P W S · Connect P W + Connected · "Sign in again" dialog = **15** |
| `12 Reports` | **Reports** | December so far: you earned UGX 1,737,500 → where the money went, by category → months chart → each wallet's cash flow → links to Tax and Loan pack | Download (B25) | P W · New shop · Nothing yet · Std · S = **8** |
| | **Tax** | about UGX 295,271 with records → UGX 400,000 without → what records save → how it was worked out, rule dates and source | See how it's worked out | P W · Too early · Above the limit · Std · S = **8** |
| | **Loan pack** | links now shared: who, until when, opened how often → make a new one | Make a loan pack | P W · Make · Link ready (shown once) · Who opened it · Stop sharing · Nothing yet · Std · S = **11** |
| `13 Manage` | **Team** | who can see the books, and as what | Invite | P W · Invite · Remove · Std · S = **8** |
| | **Settings** | shop, connected number, language, permissions given, delete my data or my account | — | P W · Disconnect · Delete · Delete account · Delete requested = **6** |
| | **Billing** | is Kitabo on, and until when | Pay | Trial P W · Waiting for payment · Payment late · Ended = **5** |
| `14 Lender` | **Shared loan pack** | sales and profit by month → which months balance → where the figures come from → tax estimate → "Shared by, on, expires" | Download the PDF | P W · No longer active · Couldn't load · S = **5** |
| `15 Admin` | **Admin** | TOTP · shops · one shop + "Mark paid" · reason before opening documents · system health | — | W only = **5** |
| `16 Landing` | **Landing** | headline + WhatsApp summary → how it works → a line opens to its proof → loan pack, tax, voice notes → questions → sign up | Create your account | 1440 · 390 · 360 = **3** |

- Team's Std frames stand for Settings and Billing too (same parts, same layout). The others without their own state frame (proof offline, lender, admin) are named in DESIGN.md, Shell (s112).
- Error frames keep every block that still works. Offline frames show saved data under the `Offline` banner, with actions that need the network disabled.
- "Nothing yet" leads to the next real step: connect WhatsApp, or send a first statement.
- Actions that need a recent sign-in (connect, share, export, delete, team) use the one "Sign in again" dialog (ADR-0023 *web accounts* §7).
- An unknown, expired or stopped link shows one neutral page (SEC-37), so it doesn't say which.

### Data added in step 1 (`design/d6/`)
D5's figures don't change. `design/d6/check-screens.mjs` imports the same `packages/domain` code and writes `design/d6/strings.json`:
- **Months:** sales, costs, owner's drawings and statement status for July, August, September, October and 1–22 November. It must hold that: their sales add up to the tax input (28,460,000); opening money on 1 July + profit − drawings = the wallets' opening total on 23 November (1,155,000); one month has a missing statement, so the honest state is drawn.
- **December so far, from the rows:** in 3,266,000 − out 1,528,500 = 1,737,500; costs by category add up to the money out.
- **Cash flow:** it closes only with a line "Waiting for your answer" (+80,000 − 45,000 − 18,000 = 17,000), because the wallets already include the three unanswered items. The frame shows that line.
- **New shop:** the MTN rows alone; week, month and first-item strings; the tax result from the real code (`too_early`, 28 days; checked s102).
- **Also:** "than the week before" strings, all three questions in the bot's words, share links, team, access log, admin rows. People and lenders are invented and obviously samples ("Sample SACCO"); links use `kitabo.example`, since there's no domain yet (Q51).

### Trade-offs
- 110 frames is a lot. The strongest alternative was to draw only the busy state (about 30 frames) and leave the rest to code. Rejected: states and new shops are where a first-time owner decides whether to trust the product. Most state frames are copies with swapped parts, so they cost little.
- The bottom bar costs 64 px on every phone screen, in exchange for one-tap switching and a visible count (user).
- Drawing Admin now, though B28 has no plan yet, may mean redrawing. It's kept to 5 plain frames.

## Cost
0 AI calls, 0 USD, 0 WhatsApp sends, 0 Figma AI calls (the cap; going over needs the user's yes). Figma writes only, plus one free-licence photo search in step 14.

## Steps
Build in fresh sessions: 1–2, 3–4, 5–7, **stop**, 8–9, 10–11, 12–13, 14–15. Save a named Figma version before and after each session. Tick a step the moment its check passes.

- [x] 1. Data: `design/d6/sample-screens.json`, `check-screens.mjs`, `strings.json`. (check: exit 0 with totals printed; `node design/d5/check-sample.mjs` still exits 0 with the same `strings.json`; break: change one month's sales → exit 1 → restore → 0)
- [x] 2. Icons `chart-bar`, `chat-text`; page `07 Shell` with the new parts; put `chat-text` on text-message rows and proofs. (check: variant counts per the table; D4's icon audit 0; 0 unbound, 0 unstyled; every tappable part ≥ 44 × 44; "Needs your help" + count fits a quarter of 360 px, and the label 40% longer wraps to two lines at most; review screenshot)
- [x] 3. `design/d6/audit.figma.js` (the checks under Verification) and `10 Core` / **Home**. (check: 8 frames; at 390, the lead figure, the open-items line and the first transaction are above the bottom bar at 844; audit 0; screenshots)
- [x] 4. **Transactions.** (check: 11 frames; the first row is in the top 60% of 844; the Staff frame has no profit figure; the transfer shows only its fee as a cost; audit 0; screenshots)
- [x] 5. **Transaction and proof.** (check: 7 frames; the amount uses the same `Money` variant as its row; W opens over Transactions; "Couldn't load" keeps the amount and the checks; audit 0; screenshots)
- [x] 6. **Needs your help.** (check: 11 frames; questions, buttons and replies equal the bot's functions, by script; "Statement doesn't add up" asks for the file again and never asks row by row, ADR-0019; audit 0; screenshots)
- [x] 7. **Stop for the user.** Compare the four screens with app-screens.md §5, §7, §11, §12, fix what fails, then show one Figma link and every frame by name. (check: the user's answer recorded for each screen; anything unmentioned counts as not reviewed)
- [x] 8. `11 Account`. (check: 15 frames; setup fields equal `AccountSetupRequest`; connect copy equals ADR-0023 §4; wrong-password and reset copy never says whether an account exists; audit 0; screenshots)
- [x] 9. `12 Reports` / **Reports**. (check: 8 frames; lines add up to the total on the frame; bar heights = data ± 0.5 px; the chart has a y-scale; the part-month is labelled; audit 0; screenshots)
- [x] 10. **Tax**. (check: 8 frames; `Estimate label` with every tax figure on every page; "Too early" and "Above the limit" show no figure; rule date and source visible; audit 0; screenshots)
- [x] 11. **Loan pack**. (check: 11 frames; the consent box is on Make and starts unticked; expiry defaults to 14 days, max 90; the link is shown once; audit 0; screenshots)
- [x] 12. `13 Manage`. (check: 18 frames; no price and no trial length anywhere; roles match dom §2; Delete says what goes, what stays and by when, from SEC-31; audit 0; screenshots)
- [x] 13. `14 Lender` and `15 Admin`. (check: 5 + 5 frames; the lender page has no app navigation and shows where the figures come from; "No longer active" doesn't say why; admin documents need a typed reason, SEC-42; phones masked; audit 0; screenshots)
- [x] 14. `16 Landing`: copy deck in `design/d6/landing-copy.md`, then the frames; photo shortlist; ADR-0024 amendment. (check: 3 frames; every headline ≤ 2 lines at 360; each claim in the deck has a source in PRODUCT.md or an ADR; 0 invented customers, numbers, prices or logos; a photo, if used, is in `assets/images/manifest.json` with source, licence and photographer, otherwise there is no photo and no empty slot; audit 0; screenshots)
- [x] 15. Whole-file audit + close-out, then show the user everything. (check: 111 frames; audit 0 on 7 pages; the break test under Verification; DESIGN.md gains the Shell section; context map rows F04–F16 point to their frames)

## Files
- Create: `design/d6/` (`sample-screens.json`, `check-screens.mjs`, `load-bot.mjs`, `strings.json`, `audit.figma.js`, `figures.json` and one `figures-<page>.json` per later page, `check-figures.mjs`, `landing-copy.md`, screenshots); `assets/images/manifest.json` only if a photo is used.
- Change: DESIGN.md (Shell), docs/adr/0024 (hero amendment), docs/context-map.md, docs/facts.md, memory.md, docs/history/sessions.md, this plan.
- Figma: pages `07 Shell`, `10 Core` … `16 Landing`; two icons on `01 Icons`; `chat-text` in the `Transaction row` and `Proof viewer` instances.

## Acceptance criteria
- WHEN a screen is drawn KITABO SHALL make the answer to its question the largest element.
- WHEN a screen shows shop data KITABO SHALL have its loading, error and offline frames, or name the frame that stands for them.
- WHEN the shop is new KITABO SHALL show small real numbers and say what is missing, never a sample-looking full screen.
- WHEN one figure appears on several screens KITABO SHALL show the same string on all of them.
- WHEN a tax figure is shown KITABO SHALL show "Estimate, not tax advice" with it.
- WHEN items are unanswered KITABO SHALL leave them out of the totals and say how many and how much.
- WHEN a staff member is signed in KITABO SHALL show no profit, report, tax or loan pack.
- WHEN a screen is viewed at 360 px with the longest name and UGX 150,000,000 KITABO SHALL show the money whole.
- WHEN a frame is audited KITABO SHALL show 0 detached parts, 0 unbound values and 0 unstyled text.

## Verification
- `node design/d5/check-sample.mjs` and `node design/d6/check-screens.mjs` → exit 0.
- `audit.figma.js`, once per page → 0 for each: detached instances; unbound fills, strokes, gaps, paddings, radii (Google button and photo excepted); unstyled text; clipped or overlapping text; tappable parts under 44 px; text contrast under 4.5:1 against the fill behind it; tax figures without the label; `%` beside a confidence word; unmasked phone numbers; leftover placeholders.
- **Same figure everywhere:** the build scripts write `figures.json` (node ID → key in `strings.json`). `node` compares every listed node's live text with its key, and every money string in Figma with the two `strings.json` files.
- Screens: P and W screenshots of each screen saved in `design/d6/` and looked at for clipping, overlaps and order.
- **Proves an invariant by breaking it:** change Home's "You earned" on the desktop frame only, detach one row → the audit reports 1 wrong figure and 1 detached part → restore → 0. It guards "figures agree across screens".

## Risks and open questions
- **Q62 (new):** when a shop's cash isn't in the books, should Kitabo hold back the profit figure? D6 shows it with a plain warning; F05 needs the final rule.
- **Q63 (new):** what does a loan pack hold when a shop has under 6 months of books? D6 shows "You have N months; lenders usually get 6 or 12" and lets the owner go on; B26 decides.
- Tax figures come from an unchecked source (Q1–Q3). If the bands change, only `tax.json`, the checker and the strings change, then the Tax, Loan pack and Lender frames.
- **Q64, answered (s105):** on an item only the owner can answer, staff see "Waiting for the owner" and no buttons. Their count and their Needs your help page hold only the items they sent.
- **"Between my accounts" needs a second step (F08, new s105):** a transfer is a pair (invariant 6), so after that choice the web must ask for the other wallet before it saves anything.
- **Q65, answered (s109):** never; a lender gets only a loan pack link (ADR-0026).
- **Q66, answered (s109):** deleting the data keeps the sign-in account, deleting the account removes both, with 3 days to cancel (ADR-0027). How lenders are told and how long records stay: ADR-0028 (s111). What the lawyer must confirm is Q67.
- **F12, new s108:** how long an invitation lasts, and how it is sent, isn't decided. The screen gives no lifetime.
- MTN PDF and receipt parsing still wait for samples (Q10, Q11), so the landing copy must be checked again before launch (L5), and the receipt frame keeps its labelled slot.
- ADR-0023 *web accounts* is still being built on another branch. If B23 changes a screen's rules before merge, step 8's frames change too.
- Money widths are measured with proportional figures (V130); F01 measures again in a browser.
- design.md's "Skills by step" for D6 names the dealt landing direction; step 14 checks the no-photo top still reads as finished, the direction's known weak spot.

## Progress
- 2026-12-22 · session 102 · plan written after a live read of the Figma file (7 pages, 124 variables, no screens), a run of the real tax code for a one-statement shop, and 3 user answers. No step built; nothing changed in Figma.
- 2026-12-23 · session 103 · plan approved by the user; steps 1–2 done. Figma versions: before `2436030331344266722`, after `2436029936197210949`.
  - **Step 1:** `check-screens.mjs` exit 0: 6 months, sales UGX 32,804,500 (September has the missing Airtel statement); December 3,266,000 − 1,528,500 = 1,737,500, 6 cost lines; cash flow 1,816,000 + 1,737,500 + 17,000 waiting = 3,570,500; new shop: more out than in by 81,000, `too_early`, 28 days; sales 37 % statements, 63 % voice notes; 74 money strings. Break (September sales + 500) → 6 faults, exit 1, no write → restored → 0, same file. `check-sample.mjs` still exit 0 with the same `strings.json` hash. `load-bot.mjs` runs the bot's own `questionMessage` and `answerReply`; this worktree has no `node_modules`, so it borrows the main checkout's packages, read-only.
  - **Step 2, icons:** `Icon/chart-bar` 68:281, `Icon/chat-text` 68:300; audit of `01 Icons`: 54 sets, 162 variants, 517 vectors, 0 faults. At 16 px `chat-text` has its two lines 1 px further apart, so they don't merge. `chat-text` is on the Text proof (51:384) and on a new text-message row in the `03 Data` review; that page: 1,670 nodes, 0 unbound, 0 unstyled.
  - **Step 2, page `07 Shell`** 69:1100 (Components 69:1101, Review [69:1103](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=69-1103)): `Nav` 70:1499 (16), `App bar` 70:1518 (2), `Question card` 71:286 (4), `List row` 71:322 (3), `Report line` 71:339 (2). Audit (1,182 nodes): 0 unbound, 0 unstyled, 0 clipped, 0 targets under 44 px, lowest text contrast 4.73. It first found 11 labels 1 px outside the phone bar (its top line took 1 px); fixed. Break (one fill unbound) → 5 → 0. All money strings and the bot's sentences equal the two `strings.json` files, by script. [Screenshot](../design/d6/shell-review-s103.png).
  - **Bar at 360 px:** "Needs your help" is 100 px on one line and a quarter is 90, so it wraps to two lines at 360 and 390; the 40 % longer label also takes two. **Open (F13):** one long word can't wrap. "Transactions" already fills its 82 px at 360, so a longer single Luganda word needs a shorter name.
  - **Added while building:** `Question card` has a `Link` text, because a rule offer is about several payments ("See these payments"). Saving shows only the tapped answer, so the card keeps its height. At 360 px the three answers take two rows, so code must hold the card's height while saving.
  - **For the next scripts:** `Nav` props: `Home label`, `Transactions label`, `Needs your help label`, `Reports label`, `Count`, `Show count`, `Shop`. Resize an instance to 360, don't make a variant. Answers are instances named `Answer 1` to `Answer 3`; set their `Label`. For hover, pressed or focus, swap the nested `Row surface`; on Pressed, turn text and icons to `text/primary`. The Figma tools are now `mcp__claude_ai_Figma__*`.

- 2026-12-23 · session 104 · steps 3–4 done: page `10 Core` 78:42, 19 of 110 frames. Figma versions: before `2436045394837720094`, after `2436036778069664375`.
  - **Step 3, Home** (section [78:43](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-43), 8 frames): P Busy 78:44, W Busy 78:330, P New shop 79:403, P Nothing yet 79:713, P Loading 79:882, P Error 79:1137, P Offline 79:1245, S Stress 79:1362. The bar starts at 780; the first transaction ends at 764 (Busy) and 763 (New shop). **Exception:** Offline, where the banner pushes it to 868. [Screenshot](../design/d6/home-s104.png).
  - **Step 4, Transactions** (section [80:1235](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=80-1235), 11 frames): P Busy 80:1236, W Busy 80:1700, P Filters 81:1740, P New shop 81:2225, P Nothing yet 81:2565, P Nothing matches 81:2897, P Staff 81:3262, P Loading 81:3593, P Error 81:4002, P Offline 81:4358, S Stress 81:4703. The first row starts at 232 (60 % of 844 is 506), at 336 under the Offline banner. Staff shows no profit. [Screenshot](../design/d6/transactions-s104.png).
  - **Audit** of `10 Core` (19 frames, 0 faults, lowest text contrast 4.73) and `check-figures.mjs`: 118 keyed figures, 0 wrong; 29 money strings, 0 unknown. **Break** on a temporary copy of Home W (another "You earned", a detached row, a raw fill, a 30 px button, an unmasked number): 7 faults, all in the copy, and 2 wrong figures, exit 1 → copy deleted → 0.
  - **Choices made while building:** the week sits in the label ("You earned, 14 Dec to 20 Dec"), so there is no page title and the first row fits above the bar. The three open items and the statement check share one card; "Answer" is Home's only green button. Wallet filters are `Category chip` instances, because `Account chip` has no Selected variant. The withdrawal and its charge are one row ("Charge -UGX 3,500"), so the charge has no row of its own. The list stops at 14 Dec, with "Show earlier payments". "Show 9 payments" in Filters is the count of Stock rows in the data.
  - **For the next scripts:** name a keyed layer `<part> · <key>` ("Transaction row · t48", "Stat group · home", "Line · home.waiting.line"; stress frames use `· stress`) and add new keys to `check-figures.mjs`. A `use_figma` return is capped at 64 KB, so the audit returns fingerprints, not texts. A failed script leaves nothing on the canvas. Frames that show a `Sheet` hold the list under it; the audit skips layout checks there. A `Skeleton` block can't be resized: narrow the instance and clip it.

- 2026-12-23 · session 105 · steps 5–6 done, step 7 waiting for the user; 37 of 110 frames. Figma versions: before `2436043164703140416`, after `2436039234780473140`.
  - **Step 5, Transaction and proof** (section [91:3428](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=91-3428), 7 frames): P Statement 91:3429, W Statement 91:3720, P Needs your help 91:3957, P Two sources 91:4286, P Loading 91:4570, P Couldn't load 91:4839, S Stress 91:6461. The amount is `Money` M, Out, in the row and in the four frames that open it. [Screenshot](../design/d6/proof-s105.png).
  - **Step 6, Needs your help** (section [94:5901](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-5901), 11 frames): P Busy 94:5902, W Busy 94:6187, P Change answer 94:6404, P Rule offer 94:6755, P Statement doesn't add up 94:7042, P New shop 94:7266, P All done 94:7433, P Loading 94:7551, P Error 94:7702, P Offline 94:7830, S Stress 94:8163. [Screenshot](../design/d6/help-s105.png).
  - **Q64:** `State badge` has a fifth variant, Waiting 92:1113 (label from the new `Signal` variable `state/waiting/label`). Transactions / P Staff 81:3262 now shows one item to answer and two waiting ([screenshot](../design/d6/transactions-s105.png)).
  - **Audit** of `10 Core` (37 frames, 7,450 nodes): 0 faults, lowest text contrast 4.73. After it, two small edits were checked on their own and not by a second full run: the open row on W Statement (0 unbound) and one note (its fingerprint matches). `check-figures.mjs`: 250 keyed figures, 0 wrong; 33 money strings, 0 unknown. **Break** on a temporary copy (a curly apostrophe in the bot's question, 54,000 for 45,000) → 2 wrong, exit 1 → copy deleted → 0.
  - **Data added:** `proofs` and `help` in `strings.json`. The checker proves that the lines beside a matched line are its real neighbours, that the balance follows from them, that "same category as the last 2 times" is true, and that the bot still says the same thing about a statement that doesn't add up.
  - **Choices made while building:** the question sits flat in the sheet, without its fact line, because the proof above it already says it. "Two sources" is a statement line with its receipt ("Also on your receipt"). "Change answer" shows the bot's three kinds, then every other category that fits the direction. When the MTN statement doesn't add up, its payment question goes too, so the count is 1 statement + 2 payments. On desktop the questions are 640 wide, and the row whose proof is open wears the band.
  - **Compared with app-screens.md §5, §7, §11, §12.** Fixed: the open row looked like a hover. Left for the user: the desktop table header has a fill (D5); Transactions doesn't state how many payments there are; "Waiting for the owner" cuts the wallet off "Shop supplies · Cash" on a phone; the longest name is cut beside its badge at 1280.
  - **S Stress of the proof** is taller than the sheet's 796 px limit, so its answer buttons are cut at the first screen and the sheet scrolls.
  - **For the next scripts:** content in a `Sheet` slot must be built first, then appended. Cloning a whole frame can lose the names inside its slot; clone the `Sheet` instead. `maxHeight` can't be overridden in an instance. For a proof, a question or a group of choices, the audit's fingerprint covers every visible text in order.
- 2026-12-23 · session 106 · step 7 answered by the user. **Home, Transaction and proof, Needs your help: approved as drawn** (with the known limits: Offline pushes Home's first row below the bar; the longest proof scrolls to its buttons). **Transactions: approved, with 4 fixes:** no fill on the desktop table header; say how many payments there are; don't cut the wallet beside "Waiting for the owner" on a phone; don't cut the longest name beside its badge at 1280. Figma version before: `2436038809598718946`, after `2436040570553309012`. Steps 8–9 done, 60 of 110 frames.
  - **The 4 Transactions fixes:** `Table header` 50:145 has no fill, only a hairline under it. Transactions says "47 payments, 23 Nov to 20 Dec" (27 for the new shop); the first row now starts at 262 on a phone (limit 506), 366 under the Offline banner. In `Transaction row` 50:267 the details on a phone and the name on desktop take a second line on rows that need an answer. These parts are shared, so the frames behind the proof changed too. [Screenshot](../design/d6/transactions-s106.png).
  - **Step 8, page `11 Account`** 103:42 (section [103:43](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=103-43), 15 frames): Sign in P 103:44, W 103:147, P Wrong password 103:229; Create account P 103:326, W 103:397; Check your email P 103:470; Reset password P 103:507; New password P 103:546; Set up your shop P 104:219, W 104:317, S Stress 104:393; Connect WhatsApp P Waiting 104:472, W Confirming 104:564, P Connected 104:615, P Sign in again 104:676. [Screenshot](../design/d6/account-s106.png).
  - **Step 9, page `12 Reports`** 105:42 (section [105:43](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-43), 8 frames): P Busy 105:44, W Busy 105:446, P New shop 105:801, P Nothing yet 105:1035, P Loading 105:1120, P Error 105:1426, P Offline 105:1748, S Stress 105:2117. [Screenshot](../design/d6/reports-s106.png).
  - **Audit** with the script in the repo, all three pages in one run after the last edit: `10 Core` 37 frames, 7,467 nodes; `11 Account` 15, 586; `12 Reports` 8, 1,915: 0 faults, lowest text contrast 4.73. An earlier run found "Dec" and "so far" overlapping by 2 px on 4 Reports frames; fixed. `check-figures.mjs` exit 0: 465 keyed figures, 0 wrong; 61 money strings, 0 unknown; bars within 0.5 px. **Breaks:** a wrong total and a 140 px bar on a temporary copy → 2 wrong, exit 1 → copy deleted; a renamed setup field in `check-screens.mjs` → 1 fault, exit 1 → restored.
  - **Data added:** `transactions`, `reports` and `account` in `strings.json`. The checker proves that the new shop's report adds up, that 27 payments is the number the bot says, and that the setup fields and Connect words equal the main checkout's `packages/contracts/src/account.ts` and `connect/code.ts` (uncommitted B23 work: run it again after B23 merges).
  - **Choices made while building:** one consent box, because the contract has one `agree` field; the box and the wallets start unticked. Sign-in, reset and check-email copy never says whether an account exists. Connect W shows the bot's own question. On Reports, Download is the only green button and Answer is outlined; the Error frame fails only the months chart; there is one block per wallet; September's missing Airtel statement is stated under the chart. The payment count treats a move between wallets as one payment, as the bot does.
  - **Compared with app-screens.md §5, §6, §7, §11, §12.** Left for the user: (1) Reports on a phone is about 3,000 px long, with Tax and Loan pack at the bottom, in the approved order; (2) on P Loading everything below the lead figure sits 12 px higher than when loaded, and the wallets about 70 px higher, because the missing-statement line isn't held; F09 must hold both heights; (3) the phone chart has 6 month labels where the checklist says 3–4; none collide.
  - **For the next scripts:** `minHeight` can't be overridden in an instance, and resizing a layer inside an instance does nothing. The audit returns one page's result or an array of them, so several pages fit in one call.
- 2026-12-23 · session 107 · steps 10–11 done, 79 of 110 frames. Page `12 Reports` is complete (27 frames). Figma versions: before `2436052468148891225`, after `2436051879708214742` (`2436048937677859439` is a save from before the last fixes).
  - **Step 10, Tax** (section [112:1445](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1445), 8 frames): P Busy 112:1446, W Busy 112:1639, P Too early 112:1811, P Above the limit 112:1945, P Loading 112:2071, P Error 112:2195, P Offline 112:2340, S Stress 112:2529. [Screenshot](../design/d6/tax-s107.png).
  - **Step 11, Loan pack** (section [113:2174](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2174), 11 frames): P Busy 113:2175, W Busy 113:2346, P Make 113:2519, P Link ready 113:2656, P Who opened it 113:2751, P Stop sharing 113:2994, P Nothing yet 113:3205, P Loading 113:3323, P Error 113:3430, P Offline 113:3563, S Stress 113:3746. [Screenshot](../design/d6/loan-pack-s107.png).
  - **Audit** of `12 Reports` after the last edit (27 frames, 4,062 nodes, 1,186 texts): 0 faults, lowest text contrast 4.73, one web address, on Link ready only. `check-figures.mjs` exit 0: 587 keyed figures, 0 wrong; 75 money strings, 0 unknown. Pages 10 and 11 were not audited again (no shared part changed); their saved fingerprints still match. **Breaks:** on temporary copies, a wrong tax amount, a detached row, hidden labels and a ticked consent box → 2 audit faults, 1 wrong figure and 1 unknown amount, exit 1 → copies deleted → 0; the default link life 14 → 30 days in the data → 2 failures, exit 1 → restored → 0.
  - **Data added:** `tax.screen` and `share` in `strings.json`. The checker proves that the two tax lines add up by the real rates, that the new shop is still too early and the other case passes the limit, that the tax year ends when the rules say, that links default to 14 days and stop at 90 at most, that consent starts unticked, and that only one link shows its address.
  - **New in the scripts:** `Block · <key>` compares every visible text of a group; the audit has a `consent ticked` fault and lists every web address. **Known gap:** the `tax label` rule only wants one label per frame; the `Block · tax.answer` and `report:tax_sum` keys are what guard each figure, so name every new tax figure.
  - **Choices made while building, Tax:** the workings are open on the page, so "See how it's worked out" needs no button and the busy page has no green one. "Kitabo hasn't checked these rates with URA yet." sits right under the answer, and Source says "Kitabo's own notes, not URA's page". The lead is Money XL + `Estimate label`, because the Lead tile can't carry the label. "Above the limit" shows the sales, the pace (UGX 173,005,780) and the limit, but no tax figure; "Too early" shows no amount. On Error a lone label sits under the rules, although no tax figure is shown there.
  - **Choices made while building, Loan pack:** Make and Link ready are full pages; "Who opened it" is a sheet that holds Stop sharing, and Stop asks once more. 12 months is disabled with its reason (books start 1 Jul 2026), which touches Q63. "Make the link" stays enabled with the box unticked, as on Set up. The "Sign in again" dialog covers sharing too. "Nothing yet" is a shop with books but no links. The sales sources cover 23 Nov to 20 Dec only, because the sample rows do, while the pack covers 1 Jul to 20 Dec; both periods are written on the page. A link's date shows its year only when it isn't this year.
  - **Compared with app-screens.md §4.2, §5, §11, §12.** Fixed: cards side by side now end level on both desktop pages, and the desktop Back arrow hangs in the margin so the text keeps one left edge. That fix also added "Tax year ends on 30 Jun 2027" to the rules.
  - **For the next scripts:** loading rows take their heights from the busy frame. `use_figma` returns at most 5 images. Read the audit's result out of the session log instead of retyping it, and keep the `_note` in `figures-<page>.json`.
- 2026-12-23 · session 108 · steps 12–13 done, 107 of 110 frames. New pages `13 Manage`, `14 Lender`, `15 Admin`; no shared part or token changed. Figma versions: before `2436067367901015162`, after `2436050445723219772`.
  - **Step 12, Team** (section [123:43](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=123-43), 8 frames): P Busy 123:44, W Busy 123:191, P Invite 123:306, P Remove 123:403, P Loading 123:571, P Error 123:658, P Offline 123:750, S Stress 123:891. [Screenshot](../design/d6/team-s108.png).
  - **Step 12, Settings** (section [124:555](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-555), 5 frames): P Busy 124:556, W Busy 124:723, P Disconnect 124:878, P Delete 124:1081, P Delete requested 124:1249. [Screenshot](../design/d6/settings-s108.png).
  - **Step 12, Billing** (section [124:1362](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1362), 5 frames): P Trial 124:1363, W Trial 124:1475, P Waiting for payment 124:1569, P Payment late 124:1647, P Ended 124:1753. [Screenshot](../design/d6/billing-s108.png).
  - **Step 13, Shared loan pack** (section [125:43](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-43), 5 frames): P Busy 125:44, W Busy 125:271, P No longer active 125:503, P Couldn't load 125:510, S Stress 125:551. [Screenshot](../design/d6/lender-s108.png).
  - **Step 13, Admin** (section [125:742](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-742), 5 frames): W Authenticator code 125:743, W Shops 125:772, W One shop 125:894, W Reason before documents 125:1064, W System health 125:1140. [Screenshot](../design/d6/admin-s108.png).
  - **Audit** of the three pages after the last edit (28 frames, 2,169 nodes, 680 texts): 0 faults, lowest text contrast 4.73, no web address. `check-figures.mjs` exit 0: 698 keyed figures, 0 wrong; 87 money strings, 0 unknown. Pages 10–12 were not audited again (no shared part changed); their saved fingerprints still match.
  - **Breaks in Figma,** on temporary copies: a price and a trial length on Billing, a Nav on the lender page, "This link expired" on the dead link, a detached row → 1 fault each. The unmasked phone and email were tested with those two rules alone, not the whole audit → both caught. Copies deleted.
  - **Breaks in the data:** staff who see profit, staff who see reports, an accountant denied reports, deletion in 14 days, a price in the Billing words, 5 tries for a failed job, one wrong lender fingerprint → exit 1 each → restored → 0. The first break passed at first: the role check read only the "can" sentence. It now reads "cannot" too.
  - **Read from the docs by `check-screens.mjs`, not retyped:** the roles (domain.md §2), the 7 days (SEC-31), the dead-link words (flows.md §12) and the tries (BUILD_PLAN).
  - **New in `audit.figma.js`:** `price or trial length`, `lender sees app navigation`, `dead link says why`, `email` (Admin) and `crushed` (a text squeezed under 24 px).
  - **Choices, Manage:** Team offers no lender role and points to a loan pack instead (Q65). A person's row opens the Remove question, the only action in v1; to change a role, remove and invite again. Settings doesn't show the date the owner agreed, because next to the trial's end it would give away the trial length. "When Kitabo's team opens your files" shows the SEC-42 log to the owner. "Download your data" is there because of the export right in the threat model. Delete offers no way back once asked (Q66). Billing says "You see the price before you pay".
  - **Choices, Lender:** profit leads. The page says 5 of 6 months balance and what that means, names the missing statement, and gives the items not counted. The sources cover 23 Nov to 20 Dec only, because the sample rows do; the period is written there. On phones each link detail sits under its label, so long names wrap.
  - **Choices, Admin:** the reason for opening documents is its own page. "Mark as paid" asks for a reference and a reason but shows no amount, because the price isn't decided (Q12). The admin bar is made of library buttons; no new part.
  - **For the next scripts:** one `use_figma` call can audit several pages if each is loaded with `page.loadAsync()`. Texts inside instances of a fresh clone can't be found in the same call, so break plain texts on a copy. Dates in titles use non-breaking spaces.

- 2026-12-23 · session 109 · the user answered Q65 and Q66 and said `11 Account` and `12 Reports` are okay for now; 108 of 111 frames. Figma versions: before `2436109702867877999`, after `2436108771393022469`.
  - **Settings** (section [124:555](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-555), now 6 frames): the Delete part has two rows, Delete my data and Delete my account, on P Busy, W Busy and P Disconnect; P Delete and P Delete requested reworded; new P Delete account 134:1514. [Screenshot](../design/d6/settings-s109.png). Built from library parts; no shared part changed.
  - **Audit** of page 13: 19 frames, 1,632 nodes, 444 texts, 0 faults, lowest contrast 4.73. `check-figures.mjs` exit 0: 86 frames, 704 keyed figures, 0 wrong. Before the frames were changed it named all 8 out-of-date blocks.
  - **New checks in `check-screens.mjs`:** the 3 days come from SEC-31; the two delete pages must not mix up the sign-in account. Breaks: each page without its sign-in line, and 5 days in SEC-31 → exit 1 each → restored → 0.
  - **Choices:** deleting the data also removes the WhatsApp connection, because it links to the shop. Loan pack links don't come back if the owner changes their mind.

- 2026-12-23 · session 110 · step 14 started: copy deck [landing-copy.md](../design/d6/landing-copy.md) written and **approved by the user** as proposed: the weekly message at the top, the tax estimate without the saving, no price. Step 14 done; 111 of 111 frames. Figma versions: before `2436117536335137034`, after `2436115045825111717`.
  - **Checked:** the deck's money strings and bot messages equal the two `strings.json` files (0 faults; one wrong figure → caught). Headlines measured in real Literata: 2 lines or fewer at 360; the tile's "Your real profit, without typing" takes 3.
  - **Page `16 Landing`** 138:42 (section 138:43, 3 frames; deleted in s115): W 1440 138:44, P 390 138:566, S 360 138:982. Library parts only; no new component or token.
  - **Audit** after the last edit: 3 frames, 1,150 nodes, 391 texts, 0 faults, lowest text contrast 4.73, every headline 2 lines or fewer. `check-figures.mjs` exit 0: 89 frames, 749 keyed figures, 0 wrong; it now compares every sentence in the landing sections with the copy deck (not the top bar). Pages 10–15 were not audited again (no shared part changed). **Break** on a temporary copy: 6 planted faults, 6 caught by the audit; 3 changed blocks, 3 caught by the figure check, exit 1 → copy deleted.
  - **New in `audit.figma.js`:** `headline over 2 lines` and `landing promise` (price, trial length, customers, savings).
  - **Choices made while building:** the top-bar button is Secondary, so the first screen has one green button. The hero uses `Chat frame`, cropped under the message with its message box hidden, because the part can't be made shorter. On desktop the proof sits beside the statement and the books. On phones the transfer, lender and tax cards have no panel round them, and at 360 "Between my accounts" wraps to two lines (a text override on that row).
  - **For D7, B24 and L5:** the weekly message isn't built and its words are a draft; it shows 08:00, the job's planned time, while the sample chat reads the statement at 08:02 the same day. Launch conditions are listed in the deck.
  - **No photo:** 4 candidates listed in the deck, none good enough.

- 2026-12-23 · session 111 · the user answered Q67 and Q9 (ADR-0028); still 111 of 111 frames, four of them changed. Figma versions: before `2436117055855303128`, after `2436118516683456798`.
  - **Loan pack / P Make** 113:2519: new field "Their email, if you know it". [Screenshot](../design/d6/loan-pack-s111.png).
  - **Settings / P Delete** 124:1081, **P Delete account** 134:1514, **P Delete requested** 124:1249: the two records say 5 years; a line says who tells lenders; the requested page lists them, with a message to copy. [Screenshot](../design/d6/settings-s111.png). Library parts only; no shared part changed.
  - **Audit** of pages 12 and 13: 46 frames, 5,719 nodes, 1,642 texts, 0 faults, lowest contrast 4.73. `check-figures.mjs` exit 0: 89 frames, 752 keyed figures, 0 wrong; before the change it named the 4 out-of-date blocks. Pages 10, 11, 14, 15 and 16 were not audited again.
  - **Breaks:** 10 years in SEC-31, a lender email off the `.example` domain, no lender to email, one changed sentence → exit 1 each → restored → 0.

- 2026-12-23 · session 112 · step 15 done. Figma versions: before `2436121591859353159`, after `2436120272251992981`; no frame changed between them.
  - **Audit** of all 7 pages in one run: 111 frames, 15,620 nodes, 4,248 texts, 0 faults, lowest text contrast 4.73, one web address (Link ready). Nothing sits outside a section. `check-figures.mjs` exit 0: 89 frames, 752 keyed figures, 0 wrong; `check-screens.mjs` and `check-sample.mjs` exit 0.
  - **Break** on a temporary copy of Home / W Busy: "You earned" changed to 468,500 (a real amount from the data, so only the keyed check can catch it) and one row detached → 1 detached part and 1 wrong figure, exit 1 → copy deleted → 37 frames, 7,467 nodes, 0 detached, exit 0.
  - **Screenshots:** fresh renders of all 14 sections compared with the saved ones. 8 are byte-identical, 4 differ only in the grey margin round the section, and 2 changed because of the shared-part fixes of s106: [Home](../design/d6/home-s112.png) and [the proof](../design/d6/proof-s112.png). Both looked at.
  - `audit.figma.js` now takes a list of pages.

- 2026-12-23 · session 115 · the user rejected the landing page as drawn: it shows messages and receipts before it says what Kitabo does. They asked for a welcome over a background video or image, the problems Kitabo solves, and places for pictures and film, each with a description. This reverses "no photo at the top" (s102). Figma versions: before `2436126372174063977`, after `2436140708767590430`.
  - **Version 2, a draft beside version 1:** section [Landing v2](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-761): W 1440 155:775, P 390 155:1047, S 360 155:1283, and a `Media slot` component set 155:774 (its notes hide with one switch). Copy and shot list: [landing-copy.md](../design/d6/landing-copy.md).
  - **Checked** with the core rules of `audit.figma.js`, run on the three frames: 943 nodes, 371 texts, every headline 2 lines or fewer, lowest text contrast 4.73, 1 fault (the closing headline's box under a photo note), fixed after the run and confirmed clear by measuring. Contrast over real footage can't be known yet.
  - **Choices:** the weekly message moved to the fourth section; phones get a still instead of the video; content is 1312 wide on desktop, not 976; white labels on the dark hero are colour overrides on `Button` (Quiet), so F02 may need a variant for pictures.
  - **Approved by the user** the same day, "though it should not be a dark color anywhere", and version 1 was to be deleted. Figma versions: before `2436151811244432905` (still holds version 1), after `2436145122918201278`.
    - The section is now [Landing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-761), the only one on page 16. The hero, the film section and the close are on light stone with ink text; the `Media slot` set has only its light version, so `Button` needs no variant for dark pictures. The shot notes now ask for bright pictures. [Screenshot](../design/d6/landing-s115.png).
    - **Audit** of page 16: 3 frames, 943 nodes, 371 texts, 0 faults, lowest text contrast 4.73, every headline 2 lines or fewer. New rule `dark area`: 0 on the page, 1 on a temporary copy with a dark hero, copy deleted, 0 again.
    - `check-figures.mjs` reads the new deck: 89 frames, 767 keyed figures, 0 wrong; one changed sentence in the deck → 3 wrong, exit 1 → restored → 0. `check-screens.mjs` and `check-sample.mjs` exit 0.
    - ADR-0024's landing hero line is amended. The browser title in the deck changed with the headline.
- 2026-12-23 · session 116 · **the open shop menu** (asked for by the user, relayed by another session): section [Shop menu](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=180-9133) on `10 Core`, 4 frames. [Screenshot](../design/d6/shop-menu-s116.png). 115 frames. Figma versions: before `2436152179550376259`, after `2436151810185074040`.
  - **Rows:** owners see Team, Billing, Settings and Sign out. Staff and accountants see Settings and Sign out, because only the owner manages the team and billing (domain.md §2) and anyone can delete their own account (ADR-0027).
  - **Choices:** a `Sheet` with the shop's name on phones; on desktop a 360 px menu, 4 px under the shop name, with the button shown pressed while it is open. The rows are the ones from `07 Shell`. For staff the line under Settings says "WhatsApp, language, your account". An accountant has the staff menu with the owner's four places, so it has no frame of its own. No new part.
  - **Audit** of `10 Core`: 41 frames, 8,716 nodes, 2,132 texts, 0 faults, lowest text contrast 4.73. New rule `staff sees team or billing`. `check-figures.mjs`: 93 frames, 835 keyed figures, 0 wrong; the figures of the 37 older frames didn't change. `check-screens.mjs` builds the rows from domain.md §2.
  - **Break:** "Team" in a temporary copy of the staff menu → the new rule fires and the menu's text no longer matches; copy deleted. "Staff may manage the team" in domain.md → `check-screens.mjs` exit 1 → restored → 0.

## Result
Done 2026-12-23 (s112); the landing page was redrawn and approved in s115. The shop menu was added in s116. 115 frames on 7 pages (`10 Core` to `16 Landing`), drawn from library parts and one dataset that adds up. The final audit is 0 on every page, and all 835 keyed figures equal the data.

**Reviewed by the user:** `10 Core` approved (s106); `11 Account` and `12 Reports` "okay for now" (s109); `16 Landing` approved (s115). `13 Manage`, `14 Lender` and `15 Admin` look fine to the user (2026-12-23, relayed by another session). **Not reviewed yet:** the new email field on Loan pack / P Make (s111); the open [shop menu](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=180-9133) (s116).

**For D-review** (found at close-out, not changed)
- **Staff and accountants have no Settings page of their own.** Their menu opens Settings, but `13 Manage` shows only the owner's, with the shop, "Delete my data" and what the owner agreed to. Theirs should hold their WhatsApp number, language and "Delete my account".
- "The answer is the largest element" isn't met everywhere. On Loan pack and Team on desktop, the page title (28) is larger than the answer (22). In the proof sheet the title (18) is larger than the amount (16), because the amount keeps its row's size for the opening move; the user approved that sheet (s106).
- The words "Needs your help" on the phone bar end 1 px above its bottom edge (measured on Home). The safe area gives them room on some phones only.

**Not covered by the checks**
- 22 frames hold no keyed figure (stress, loading, empty and error frames), so only the audit guards them.
- The `tax label` rule wants one label per frame, not one per figure. The landing top bar isn't compared with the copy deck.
- Contrast is checked for text only, and only against solid fills. Borders and icons wait for D-review. Text over the landing's real footage must be measured when the files exist (F03).

**For the code**
- F05: whether to hold back the profit when cash isn't in the books (Q62).
- F08: "Between my accounts" must ask for the other wallet before it saves; the question card must keep its height while saving.
- F09: hold the heights of the lead figure and the missing-statement line while loading, or the page shifts by 12 and about 70 px.
- F11, B26: a loan pack with under 6 months of books (Q63).
- F13: a long single Luganda word doesn't fit the phone bar at 360.
- After B23 merges, run `check-screens.mjs` again: page 11 was checked against its uncommitted files.

## What we learned
- Give every figure a key when it is drawn. That is what let 752 figures on 89 frames be checked after each session, and it named the out-of-date blocks before anyone looked.
- Put the audit script in the repo and run that copy. One call can cover all 7 pages.
- Compare renders byte by byte at the same size. It shows at once which screens a shared-part fix has touched.
- A frame count proves that the planned frames exist, not that the plan was complete: the shop menu was in the Shell table but never in the list of frames (drawn in s116).

## Next session
"Plan D7 (WhatsApp flow prototypes) in the worktree `.claude/worktrees/d1-research-moodboard`. D6 is done (s112): Figma file NzSyyzAwgFzot9Ou5fzCCA, pages 10–16, data in design/d5 and design/d6. Read .claude/rules/design.md, DESIGN.md, the D6 plan's Result and BUILD_PLAN §6 D7 first. Write the plan and stop for approval."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

plan approved (s103): 15 steps, 110 frames; steps 1–2 (s103): `check-screens.mjs` exit 0, break FAIL → PASS; `01 Icons` 54 sets / 162 variants audit 0; `07 Shell` 5 sets / 27 variants, 1,182 nodes audit 0, break 5 → 0 ([review](../design/d6/shell-review-s103.png)); steps 3–4 (s104): [`10 Core`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-43) 19 of 110 frames, audit 0, `check-figures.mjs` 118 figures 0 wrong, break 7 + 2 → 0 ([Home](../design/d6/home-s104.png), [Transactions](../design/d6/transactions-s104.png)); steps 5–6 (s105): [proof](../design/d6/proof-s105.png) 7 frames, [Needs your help](../design/d6/help-s105.png) 11, page audit 0 on 37 frames, `check-figures.mjs` 250 figures 0 wrong, break 2 → 0; step 7 answered, 4 Transactions fixes applied (s106); steps 8–9 (s106): [`11 Account`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=103-43) 15 frames, [`12 Reports`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-43) 8, 60 of 110; audit 0 on 3 pages, `check-figures.mjs` 465 figures 0 wrong, break 2 → 0 ([Account](../design/d6/account-s106.png), [Reports](../design/d6/reports-s106.png), [Transactions](../design/d6/transactions-s106.png)); steps 10–11 (s107): [Tax](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1445) 8 frames, [Loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2174) 11, 79 of 110; page `12 Reports` audit 0 on 27 frames, `check-figures.mjs` 587 figures 0 wrong, breaks → 0 ([Tax](../design/d6/tax-s107.png), [Loan pack](../design/d6/loan-pack-s107.png)); steps 12–13 (s108): [`13 Manage`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=123-43) 18 frames, [`14 Lender`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-43) 5, [`15 Admin`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-742) 5, 107 of 110; audit 0 on the 3 pages, `check-figures.mjs` 698 figures 0 wrong, breaks → 0 ([Team](../design/d6/team-s108.png), [Settings](../design/d6/settings-s108.png), [Billing](../design/d6/billing-s108.png), [Lender](../design/d6/lender-s108.png), [Admin](../design/d6/admin-s108.png)); Settings changed for ADR-0027 (s109): 108 of 111, page 13 audit 0 on 19 frames, `check-figures.mjs` 704 figures 0 wrong, 3 breaks → 0 ([Settings](../design/d6/settings-s109.png)); not committed; step 14 (s110): `16 Landing` (redrawn in s115) 3 frames, audit 0, 749 figures 0 wrong, break 9 of 9 caught; Q67 changes (s111): pages 12–13 audit 0, 752 figures 0 wrong, 4 breaks → 0; step 15 (s112): all 7 pages audited in one run, 111 frames, 15,620 nodes, 0 faults, break 1 + 1 → 0 ([Home](../design/d6/home-s112.png), [proof](../design/d6/proof-s112.png)); not committed
