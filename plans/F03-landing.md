# F03 · Landing page

Status: in-progress

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->
<!-- Approved by the user 2026-12-26 (s213), to build in a new session, with four changes: D1, D2, D3 and D5 below are the user's answers. -->

**Request:** "Develop it, i mages and video will come in later" (2026-12-26), then "Plan and build F03 (landing page), branch f03-landing. […] Photos and video come later. Stop for my yes on the plan before any code."
**Builds on:** F01, F02, F04 (merged, PR #40) · **Gate:** D2 (passed 2026-12-24) · **Branch:** `f03-landing`, cut from `f04-close-out`, so its pull request also carries F04's closing records (`b5c59ee`)

## Goal

Someone who opens `kitabo-web.vercel.app` learns what Kitabo does, sees the sample shop's weekly message and one number with its proof, and can create an account or sign in. Today `/` shows only the word "Kitabo". The page follows the approved Figma screens and words, with Unsplash photos until Kitabo's own photos, video and film exist. Swapping one later means changing one file and one line.

## Out of scope

- The background video, "Pause video", the film and "Play the film": they come with their files.
- The proof viewer an owner opens (F07). The landing page has a still example of it.
- An app icon and a picture for shared links: neither is drawn yet.
- Making sign-up work for everyone: it needs a domain (Q51), Google's approval and a real WhatsApp number (L5).

## Decisions

**The user's answers (2026-12-26):**

- **D1 The approved words go live as they are.** I had recommended leaving out what doesn't work yet; the user chose the approved words. The "Must be true before launch" list in the [copy deck](../design/d6/landing-copy.md) stays the L5 check: receipt photos (B14), the weekly message (B24), opening a proof (F07), the lender link (B26), the tax estimate (Q1), delete in Settings (B29).
- **D2 Unsplash photos fill the picture places for now.** See "Photos" under Design for which ones may be used.
- **D3 No line about invitations** under the button. Search engines are still asked not to list the site until launch (L5).
- **D4 Someone signed in goes straight to their shop,** as on Sign in and Create account. If the API can't be reached, they see the landing page.

**The user's changes after the first look (2026-12-26, s214):**

- **D11 The page moves, with Motion, GSAP, Lenis and Three.js** ([ADR-0055](../docs/adr/0055-landing-page-motion-libraries.md)). It replaces D7's "CSS only" and D10.
- **D12 A full footer:** Explore, Your account, Legal and Contact, with "Kampala, Uganda" and a stand-in email, `hello@kitabo.example`, that reaches nobody (V262). `NEXT_PUBLIC_SUPPORT_EMAIL` replaces it, so D8's "Get help" is gone. The approved Figma frames still show the old footer.
- **D13 After the second look (user):** "See how it works" is the outlined button with a solid face, because the photo showed through the plain one; the footer's links are never underlined and turn grey under the mouse. The approved Figma frames still show the plain button.
- **D14 A lighter haze on the first and the last photo (user, third look):** 78% instead of 86% behind the words, with a softer edge and no visible band. The bar at the top keeps 86%.
- **D15 Buttons fade under the mouse (user, fourth look):** every button's colours take 200 ms, not 120. Over a photo they take 320 ms and each keeps its own colour, only stronger: the light ones fill with the stone of `bg-field`, the green one turns a richer green (`action-primary` mixed with `state-match-fg`). An ink fill was built first and the user refused it: no dark fill on hover. This changes the shared button on every screen, in time only.
- **D16 The last photo fades slowly into the page (user, fifth look):** on a computer it began at 38% of the width, beside a plain block, so its light was a narrow strip that looked like a hard edge. It now begins under the words and the light falls in one even curve over about 37rem. It can't fill the section as the first photo does: the person stands in its middle, under the headline.
- **D17 Kitabo has a logo (user, 2026-12-28):** the user's SVG, kept as `assets/brand/kitabo-logo.svg`, replaces the word "Kitabo" at the top of every page and in the footer. In a bar the symbol stands beside the name, because the original's name, under the symbol, is too small to read there. The symbol alone is the tab icon, the home-screen icon and the sender in the sample chat. Its three colours were already tokens. The Figma frames still show the word.
- **D18 Each photo opens in its own way, and texts arrive line by line (user, 2026-12-28):** the user asked for smoother motion, from better references. Headings rise line by line from behind a mask; texts follow softly; the sample message comes in one line after another, and its figures only fade. Photos open where they stand: upwards beside the problems and the three ways to send, sideways for "earned", the lender, tax and the close; the market photo is a small window that grows with the scroll. Every photo drifts a little inside its place, and the first one comes closer while its words lift away. No new library: SplitText is part of the GSAP we have. References: [Osmo, masked text](https://www.osmo.supply/resource/masked-text-reveal), [Codrops, pictures opening through masks](https://tympanus.net/codrops/2026/03/11/svg-mask-transitions-on-scroll-with-gsap-and-scrolltrigger/), [PandaPay's case study](https://www.awwwards.com/case-study-crafting-a-digital-experience-in-the-banking-space-for-pandapay.html), [Emil Kowalski on clip-path](https://emilkowal.ski/ui/the-magic-of-clip-path), [GSAP SplitText](https://gsap.com/docs/v3/Plugins/SplitText/).

**Defaults picked:**

- **D5 The two video places show a photo,** with no "Pause video" and no "Play the film", because there is nothing to play. The sentence that introduces the film stays: it is approved wording, and the three steps under it tell the same story.
- **D6 The payment row in the proof section links to the proof beside it** (`#proof-example`). So its arrow is honest, `TransactionRow` is used as it is, and on a phone the tap scrolls to the proof. "Technical details" is left out, because there is nothing to unfold.
- **D7 The one moving scene is CSS only** (ADR-0025): as the proof comes into view, the band wipes across the matched statement line. It is driven by scrolling where the browser supports it. Elsewhere, and with reduced motion, the band is simply there.
- **D8 "Get help" appears in the footer only when `NEXT_PUBLIC_SUPPORT_EMAIL` is set** (fault 11), as in the shop menu (F02 D4).
- **D9 The price answer keeps its approved words.** "It's free to start" (fault 28) waits for Q18.
- **D10 No client code of our own on this page.** Links and CSS do everything.

## Context

- Invariants touched: 3 (money through `Money`), 12 (the sample phone is masked), 14 (the tax text carries "Estimate, not tax advice").
- ADRs: 0024, 0025, 0052, 0054.
- Facts and questions: V236, V239, V260 (Unsplash's licence); Q18, Q51, Q117.
- Rules: `.claude/rules/design.md`. Words, motion and layout: [DESIGN.md](../DESIGN.md). Imagery rule: PRODUCT.md, "Brand Commitments". Faults: 11, 23, 28 in the [review](../design/review/report.md).
- Design: Figma `NzSyyzAwgFzot9Ou5fzCCA`, page `16 Landing`: W 1440 `155:775`, P 390 `155:1047`, S 360 `155:1283`. Words, browser title, description and shot list: the copy deck. Sample data: `design/d6/strings.json` → `proofs.t43`, `home`.
- Skills: `figma-design-to-code`; design-taste-frontend for its gate only (`inspect.mjs --allow still-page`), never a new look; impeccable `audit` and `polish`; `web-design-guidelines`.
- Code read: `src/server/guard.ts` (`maybeSignedIn`, `landingFor`), `src/ui/transaction-list.tsx` (a row is always a link), `src/ui/app-link.tsx` (a `#` link is a plain one), `src/csp.ts` (`img-src 'self'`, no `style` attributes), `src/env.ts`, `app/setup/page.tsx` (how Terms and Privacy are linked), `e2e/pages.ts`, `e2e/fonts.spec.ts`, `e2e/security.spec.ts`, `test/styles.test.ts`.
- There is no `apps/web/public`, no `assets/` folder and no image manifest yet.
- `sharp` can't be loaded from `apps/web` on this machine, so don't count on Next's image optimiser. Unsplash's image server can probably send a photo already cut and compressed (not tried yet).

## Design

- **Principle:** the page is still HTML. The browser gets words first, one photo it needs at once, and everything else only when it is scrolled to.
- **Data, contracts:** none.
- **Flow:** `/` → signed in? [network call to our API, only when there is a session] → their shop, else the page.

### Photos

- **Which:** 11 places, from the deck's shot list. Real photos of East African or other African traders in their own shops first, in bright daylight, with the same person in more than one place when a photographer has a series. No studio stock, and no AI-generated people (PRODUCT.md).
- **Licence:** only free Unsplash photos. Those marked **Unsplash+** (`/plus`, often by Getty Images) are a paid tier: don't use them.
- **No false claim:** nothing on the page, `alt` text included, says or hints that the person uses Kitabo. Skip photos with a readable brand, number plate, phone number or child's face.
- **The user picks:** step 2 shows a contact sheet with 2 or 3 candidates per place, before any go into the page.
- **Where they live:** downloaded into the repo and served from our own address, because the CSP allows only that. Each is listed in `assets/images/manifest.json` with its page, photographer, licence and date (design.md).
- **Weight:** WebP or AVIF, one phone size and one desktop size. The first photo loads at once, the others when scrolled to. Width and height are always set, so nothing jumps.
- **Words on a photo** (first screen and close) must reach 4.5:1, measured on the real photo. If they don't, use a lighter photo or a light stone layer, never a dark one (deck).
- A starting search: `unsplash.com/s/photos/african-shopkeeper`. Seen there, free: `iLv6fkrr6Jk` (a man in a small shop), `xpN74d8BRwA` (a shop doorway), `zlZnNIS7eDk` (a trader with tomatoes). Listed from their titles only; nobody has looked at them yet.

### Parts

- `src/landing/`: `words.ts` (every sentence), `landing.tsx` (the sections in the approved order), `picture.tsx` with `pictures.ts` (11 places: file, sizes, `alt`), `chat.tsx`, `proof-example.tsx`, and a stylesheet for each part.
- Type sizes are the approved ones: on a phone the headline is Display L and section titles are Heading L; on desktop they are Display XL and Display L.
- On a phone the top bar holds only Kitabo and Sign in.

**Failure modes:** the API is down → a signed-in person sees the landing page. A photo doesn't load → its place keeps its size and stone colour, and the words stay readable. No JavaScript → the page is whole.

**Trade-off:** photos kept in the repo make it a little larger, but they need no outside service and no CSP change. The strongest rejected option was to show them straight from Unsplash's address, which would send every visitor's IP address there.

## Cost

USD 0 AI, 0 WhatsApp sends, no new dependency or service. Nothing hosted changes until the merge.

## Steps

- [x] 1. Top bar, first screen without its photo, footer, page title and description, no search listing, and the signed-in redirect. `/` joins `OPEN_PAGES`; tests that used the old `h1` move to a page that still has it. (check: `pnpm test:web landing fonts security`)
  - s214: `pnpm test:web` → 218 passed (6.0m); `/` adds 0.0 KB of our own JavaScript. The size test in `fonts.spec.ts` moved to `/signin`.
- [x] 2. Photo candidates on one contact sheet, and the user picks. Meanwhile go on with step 3. (check: the user's picks, written here)
  - 2026-12-26, s214: 23 photos shown, cropped to their places. For the other eight places the user chose "Use all eight": problem `P1I-0jnT3cE` (Payam Moin Afshari), statement `cUbA4jspecE` (Ali Mkumbwa), receipt `iJMitgqRaZ8` (Michael Walter), voice note `6vIviOLmIQw` (Mugabi Owen), what you earned `7CWzZ_3Z04s` (Muhammad-Taha Ibrahim), film place `2WmVYrCwEKg` (Ivan Sabayuki), lender `PTranMqNl4M` (Ninthgrid), tax `or6XIv5fO3Q` (Ben Iwara).
  - For the first screen and the close they answered "i like all of them", which picks none, so the recommended pair goes in: `NbElTfYBBho` (Andrew Itaga) on top, computer and phone; `lAlulR3mQyM` (Derrick Pare) at the close.
  - Searched through Firecrawl's Unsplash search with `license=free` (145 credits, no AI spend).
- [x] 3. The problem, What you send, What you get, How it works, Ready when someone asks, Questions, Close. (check: every sentence equals the deck; every link leads somewhere)
  - s214: `e2e/landing.spec.ts` reads the deck and checks both ways: every sentence is on the page, and the page says nothing else.
- [x] 4. The chat, and the proof example with its scene. (check: figures equal `strings.json`; reduced motion shows the same end state)
  - s214: compared with `strings.json` in the message, the books and the proof; without JavaScript and with reduced motion the text is the same.
- [x] 5. The chosen photos, their sizes and the manifest. (check: contrast of the words on both photos ≥ 4.5:1; page weight on a phone noted here)
  - s214: worst contrast of any text on a photo, at 360, 390, 768, 1024, 1440 and 1920 px: 4.9 (the brand at 768); headline 6.2 or more. The light layer sits behind the words, so it grows with the text.
  - Photos on a phone of 390 × 844: 213 KB before scrolling (three photos), 593 KB for the whole page. On a computer 1,161 KB for the whole page.
  - **Not met as written:** before scrolling, Chrome fetches every photo within about a screen and a half, not only the first. `content-visibility` keeps it to that. Holding those back too takes script (D10).
  - The photos sit in `apps/web/src/landing/photos/` and are imported, so each gets a hashed name that browsers keep for good. Files in `public/` are asked for again on every visit.
- [x] 6. Compare with Figma at 390, 768 and 1440 px; list each difference here and fix it. (check: side-by-side screenshots)
  - s214, frames `155:775` and `155:1047` beside the build. **Fixed:** on desktop the payment card stood above its heading (a test now holds the order); headings wrapped differently; the check lines, the tax label and the two halves of Questions on a phone were 4 to 8 px off.
  - **Left, on purpose:** no "Pause video", "Play the film", shooting notes or "Technical details" (D5, D6). A light layer behind words on a photo; at the close on desktop the photo starts under the words and fades in (D16). The first screen is never taller than the window, so the button is always on it. The payment card has the thin border every list has (F02). Big headlines run about 2% wider, because we load Literata without its optical sizes (F01 D8, V232): the 58 KB more isn't worth it on a phone.
  - There is no 768 px frame. Between 640 and 1,023 px the page keeps phone type and puts pictures side by side.
- [x] 7. Close the page: `inspect.mjs --allow still-page`, impeccable audit and polish, `web-design-guidelines`, then Lighthouse. (check: axe 0; our own JavaScript 0 KB, or the figure explained; Lighthouse mobile ≥ 90)
  - s214: `node scripts/lighthouse.mjs /` → 97, 97, 89: median 97 (LCP 2.4 s, CLS 0). In Git Bash put `MSYS_NO_PATHCONV=1` before it, or `/` becomes a Windows path. axe 0 at 390 and 1280 px; 0.0 KB of our own JavaScript.
  - Fixed after the detectors and guidelines: the colour bands no longer use a page-wide shadow; a skip link (`ui/skip-link.tsx`, shared with `PageFrame`); no paragraph ends on a single word.
  - `inspect.mjs --allow still-page` still names these, kept because the approved frames draw them or the plan allows them: the outlined chat, bubble and list, the line under the chat's top, the card colour, the light layer behind words, no video yet. `literataExt` "not loaded" is a false alarm: that file loads only for letters such as ŋ (V232). The guidelines' Title Case rule is skipped (design.md).
- [x] 9. Motion and the footer (D11, D12). (check: nothing fetched before the first move, with reduced motion or with data saving; contrast; Lighthouse ≥ 90)
  - s214: before the first move 0.4 KB of ours; after it 49.6 KB on a phone and 57.2 KB on a computer, plus Three.js (about 137 KB) once the mouse crosses the first photo.
  - Lighthouse 90, 93, 95: median 93. Side by side in the same hour the page without motion scored 93 (5 runs each), so today's 97 is the computer's better hour. Two things had cost points and are gone: starting the libraries at `load` (84), and zooming the first photo on a phone as it opens (about 4).
  - A phone slowed four times scrolls at 60 frames a second; two to four pauses of 0.1 to 0.2 s when the motion starts.
  - The ripple bent the trader's face, so faces are marked in `pictures.ts` and stay still; the close photo, nearly all face, has none.
- [x] 8. Full checks, records, and the user's look at it on this computer. (check: the commands under Verification) s214: the user looked, then said to push and merge (2026-12-28).
  - s214: checks and records done (Result). Left: the user’s look.

Push, pull request and merge each wait for the user's yes. The merge puts the page on the public site.

## Files

- Create: `apps/web/src/landing/*`, `apps/web/e2e/landing.spec.ts`, the photos (the folder is chosen from Next's bundled docs), `assets/images/manifest.json`.
- Change: `apps/web/app/page.tsx`, `apps/web/app/layout.tsx` (no search listing), `apps/web/e2e/pages.ts`, `fonts.spec.ts`, `security.spec.ts`, `design/d6/landing-copy.md` (Unsplash for now), `docs/context-map.md`, `memory.md`, `docs/history/sessions.md`.

## Acceptance criteria

- WHEN someone without a session opens `/`, KITABO SHALL show the whole page, with Create your account and Sign in on the first screen.
- WHEN someone signed in opens `/`, KITABO SHALL send them where Sign in would.
- WHEN there is no video or film, KITABO SHALL show no button for it, and no shooting note.
- WHEN a phone opens the page, KITABO SHALL load only photos within a screen and a half before the visitor scrolls. (Was "only the first photo"; see step 5.)
- WHEN JavaScript is off or motion is reduced, KITABO SHALL show the same words and figures.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test`; `pnpm test:web`; `node scripts/lighthouse.mjs /`; `node design/d6/check-figures.mjs`.
- Screens at 390, 768 and 1440 px, beside the Figma frames.
- A test compares the page's sentences with the copy deck. Proved once by changing a word.
- Invariant 3: change one sample figure, and the test that compares it with `strings.json` fails. Then restore it. Invariant 14: remove the label under the tax text, and its test fails. Then restore it.

## Risks and open questions

- **The public page promises things that don't work yet** (D1). It matters most once strangers are invited.
- **A stranger can't finish signing up today:** confirmation emails reach only our team's addresses (V113), Google sign-in admits only listed test users (Q51), and the bot is on a test number that answers only allowed phones (V92). Nothing on the page says so (D3).
- The privacy notice says real customers' voice notes don't go to Sunbird until it confirms its terms (Q19), while the page offers voice notes. Settle it before L5.
- Unsplash's licence page says nothing about the people or brands in a photo, so avoid close, recognisable faces beside a claim where a good alternative exists.
- Q117: the reset link on the public address hasn't been tried.
- A full-screen photo on a phone is the biggest risk to Lighthouse 90.

## Progress

2026-12-26 · session 213 · plan written, changed to the user's four answers and approved; no code. Next: step 1.

2026-12-26 · session 214 · steps 1 to 7 built and committed on `f03-landing`; nothing pushed. Left: the user's look, then push, pull request and merge, each with a yes.

## Result

**2026-12-26, session 214.** The landing page is built on this computer: nine sections with the approved words, ten Unsplash photos, the sample shop's weekly message, and one payment beside its proof. It is complete as plain HTML; motion is added at the visitor's first move (step 9). Nothing is pushed or deployed.

**Evidence, with the motion, the footer and D13:** `pnpm lint` and `pnpm typecheck` exit 0; `pnpm test` 146 files / 2,909 passed; `pnpm test:web` 231 passed (6.8m), then the motion, footer and contrast tests three times each, 51 passed; `/` at 0.4 KB of ours at first, then 49.6 KB on a phone and 57.3 KB on a computer, plus Three.js; Lighthouse as in step 9, not measured again after D13 (the laptop was on battery).

**Evidence with the new motion, D18 (2026-12-28, the latest):** `pnpm lint` and `pnpm typecheck` exit 0; `pnpm test` 146 files / 2,911 passed; the full browser suite 237 passed (5.2m); eight photos opened in each of nine visits, none stuck; `/` at 0.4 KB of ours at first, then 58.9 KB on a phone (cap 65) and 66.6 KB on a computer (cap 75), plus Three.js; contrast of anything over a photo 4.9 or more; Lighthouse 95, 97, 96: median 96. A phone-sized page slowed four times, scrolled end to end: half the frames within 16.7 ms, 95% within 33 ms, the worst 50 ms.

**Evidence with the logo, D17 (2026-12-28):** `pnpm lint` and `pnpm typecheck` exit 0; `pnpm test` 146 files / 2,911 passed; the full browser suite 236 passed (5.6m), with `e2e/logo.spec.ts` new; contrast of anything over a photo 4.9 or more; Lighthouse 94, 95, 95: median 95.

**Evidence after D14 to D16 (2026-12-28):** `pnpm lint` and `pnpm typecheck` exit 0; `pnpm test` 146 files / 2,910 passed; the full browser suite 231 of 232 passed (8.5m). The one that failed, "texts arrive as someone scrolls", jumped through every text in one burst, which leaves texts unseen between two frames; it now waits for two frames at each text, and passed 6 of 6. A visitor can't meet this: a text shows whenever it is on screen. Contrast of words on a photo 4.9 or more (the brand at 768 px), at the close 5.4 or more. `node scripts/lighthouse.mjs /` 96, 97, 93: median 96. Measure it alone: the same build scored 84 while other checks ran and memory was short.

**Evidence before the motion:** `pnpm lint` and `pnpm typecheck` exit 0; `pnpm test` 146 files / 2,907 passed; `pnpm test:web` 220 passed (7.9m), with `/` at 0.0 KB of our own JavaScript; `node scripts/lighthouse.mjs /` median 97; `node design/d6/check-figures.mjs` 959 figures, 0 wrong.

**Guards proved by breaking them** (one build, then restored): a changed deck word, a changed sample figure (invariant 3) and a removed tax label (invariant 14) each failed its own test.

**Not checked:** a real phone, Safari and Firefox, a screen reader, a slow real network, and anything hosted.

## What we learned

- **A contrast test can pass on a missing photo.** The first version gave exactly 10.9 at every width, because the photo's place had no height and the test measured plain stone. It now first checks that the photo fills its section.
- **Tests that only look for words don't see order.** On desktop the payment card stood above its heading while every test passed. Only the frames side by side showed it.
- CSS Modules don't promise an order between files: two classes of equal weight from two files can win either way. A class that must beat a part's own style needs a stronger selector (`.over .behind`).
- `loading="lazy"` alone fetches photos far ahead. With `content-visibility: auto` on a place of fixed size, Chrome waits until about a screen and a half.
- **A screenshot hides a painting fault.** Photos opened as empty blocks (`content-visibility: auto` skipped what was inside), yet every screenshot showed them whole, because taking one makes Chrome paint. Only a film of real scrolling (Chrome's screencast) showed it.
- **`IntersectionObserver` measures what `clip-path` leaves.** A photo shut to zero width was never "in view" after a jump, 9 times of 9. Use ScrollTrigger, which measures the place.
- **GitHub's computer has no graphics card, and that found a real fault** (first run of PR #41: 235 of 237). The ripple's clock was capped per frame, so on a slow computer a 2-second ripple ran on for more than 6. It now follows real time. To repeat it here, start Chrome with `--use-angle=swiftshader --enable-unsafe-swiftshader --disable-gpu`.
- Motion writes its last step onto what it moved, and `cancel()` doesn't take it off. Remove those styles by hand.
- Unsplash's image server cuts and compresses a photo from its address (`rect`, `w`, `h`, `fm=webp`, `q`), so no image tool is needed here. Twenty requests at once time out on this network; three at a time work.

## Next session

If it isn't merged yet: "Close F03 (landing page), branch f03-landing. It is built; the plan is plans/F03-landing.md. Ask me for the push, the pull request and the merge, one at a time, then check / on kitabo-web.vercel.app. Also ask about the reset link (Q117)."

After the merge: "Plan F05 (home), branch f05-home. Stop for my yes on the plan before any code."
