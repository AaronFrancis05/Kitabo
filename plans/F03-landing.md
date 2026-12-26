# F03 · Landing page

Status: review

<!-- Notes for the plan, not the plan yet: the next session finishes it and stops for the user's yes. No code is written. -->

**Request:** "Develop it, i mages and video will come in later" (2026-12-26, after being told that F03 waited for photos and film), then "From a new session".
**Builds on:** F01, F02, F04 (merged, PR #40) · **Gate:** D2 (passed 2026-12-24) · **Branch:** `f03-landing`, cut from `f04-close-out`, so its pull request also carries F04's closing records (`b5c59ee`)

## Goal

Someone who opens `kitabo-web.vercel.app` learns what Kitabo does and can create an account or sign in. Today `/` shows only the word "Kitabo", with no way to Sign in. The page is complete without the photos, video and film, and each one can be added later without touching the layout.

## Found so far (session 212)

- **Design, approved in s115:** Figma `NzSyyzAwgFzot9Ou5fzCCA`, page `16 Landing`: W 1440 `155:775` (7,504 high), P 390 `155:1047` (9,171), S 360 `155:1283`; `Media slot` `155:774`. Words: [landing-copy.md](../design/d6/landing-copy.md), which also has the browser title, the video rules and the shot list.
- **Don't deal a new look** with design-taste-frontend: use its gate only (`inspect.mjs --allow still-page`, ADR-0025).
- **In code already:** `Button`, `TransactionRow`, `Day`, `Money`, `StateBadge`, `AppLink`. **Not yet:** the proof viewer (F07's), the WhatsApp chat frame, a media slot, a landing top bar and footer. `TransactionRow` is always a link; the landing's sample row has nothing to open.
- **Tests that use `/`:** `fonts.spec.ts` expects its `h1` at 28/36 px, but the design has Display sizes; `security.spec.ts` looks for `</h1>`. `/` is not in `OPEN_PAGES` (`e2e/pages.ts`), so axe, tap size, page weight and stress don't check it yet.
- **CSP:** no `media-src`, so a video must come from our own address (`default-src 'self'`).
- **`sharp` can't be loaded from `apps/web` on this machine.** Check what Next 16.5.3's bundled docs say about image optimising before relying on `next/image`.
- `maybeSignedIn()` and `landingFor()` (`src/server/guard.ts`) already tell where a signed-in person belongs. Terms and Privacy are the API's `/legal` pages, as on Set up.

## To settle in the plan

1. **Claims that aren't true yet (the user's call).** The site is public now, and the copy deck lists what each claim waits for: receipt photos (B14), the weekly message (B24, on hold), the lender link (B26), the tax estimate, MTN samples (Q10), voice notes (Q19), team limits, delete in Settings, the price. Recommended: show only what works today, keep the rest in the deck, and add each back with its feature. Review faults 11, 23 and 28 touch the same lines.
2. **What stands in a picture's place until it comes.** The shooting notes never show on the live page. "Play the film" and "Pause video" have nothing to act on, so they should wait for their files. Dropping or restyling a slot changes an approved screen: the user's yes.
3. **What `/` does for someone who is signed in:** the landing page with a link to their shop, or straight to where they belong.

## Next session

"Plan and build F03 (landing page), branch f03-landing. Read plans/F03-landing.md first: it holds the findings and three things to settle. Photos and video come later. Stop for my yes on the plan before any code. Also ask me whether the reset link opened on kitabo-web.vercel.app without Chrome's red page, and record it in Q117."
