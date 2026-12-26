# F04 · Sign-in, shop setup and Connect WhatsApp

Status: done (merged 2026-12-26, PR #40)

**Request:** "Plan F04 (sign-in). F02 is done on branch f02-ui-primitives; check first that it is on main. Read .claude/rules/design.md, DESIGN.md, the F04 row of docs/context-map.md, the F02 plan's Decisions and the parts in apps/web/src/ui. Settle first whether the browser or our web server calls the API. Stop for approval before building."
**Builds on:** B23 (API and accounts), F01, F02 · **Gate:** D2 (passed 2026-12-24) · **Branch:** `f04-sign-in`, cut from `main` with F02 on it (PR #37, `0e40b4e`)

## Goal

A shop owner makes an account with email or Google, sets up the shop, and connects their WhatsApp, all from the web. They can sign in again, reset a forgotten password and sign out. It is the first time a person can use Kitabo without us making the account by hand.

## Out of scope

| Part | Goes with |
|---|---|
| Real Home, Transactions and the other places | F05–F09; F04 has a plain Home so there is somewhere to land |
| Connected number, disconnect, change password from inside | F13 |
| Joining a shop by invitation, choosing between shops | F12 |
| Admin sign-in with the six-digit code | F15 |
| CAPTCHA, contact address, final terms | L1, L4 |
| Own email domain and email design | L5 (Q51) |
| Asking which documents a shop will send (Q53) | Q46: it needs a migration and should be planned with it |
| Luganda (fault 26) | F13 |

## Who calls the API (settle first)

**Our web server calls it. The browser never does.** The browser talks to our web server only, with one exception: a password goes straight from the browser to Supabase Auth.

**Why the documents don't settle it.** ADR-0023 §2 has the browser hold the session in `@supabase/ssr` cookies. SEC-09 wants those cookies HttpOnly, which means browser code can't read them. Both can't be true. Supabase's own guide leaves HttpOnly off for this reason (V254).

| | A. Web server calls the API (recommended) | B. Browser calls the API |
|---|---|---|
| Stolen session through a script fault | Script can't read the session | Script can read it, refresh token included |
| Our JavaScript, 20 KB allowed (ADR-0052) | Small: forms and a countdown | Sign-in client alone is 25 KB, needed on every page (V237) |
| Slow 3G | Page arrives with its figures; text after about 2 s | Figures wait for the JavaScript, 5 to 7 s (F02) |
| Distance | One long trip from Kampala; web and API are both in Frankfurt | Two or three long trips per screen |
| Cost | One more hop, and web functions run on every page | Less server work |
| API changes | None: requests with no `Origin` header are already accepted | None |

**Why the password is the exception.** Supabase counts sign-ins per IP address, wrong ones included, and refreshes share the same allowance: 150 per 5 minutes (V250). If our server signed people in, all of Uganda would share that number, and one person guessing passwords could lock everyone out. Forwarding the visitor's address needs the secret key, which the web app must never hold (invariant 2). So:

1. The browser sends email and password to Supabase Auth and gets a session. This code (25 KB) loads when the person taps the email field.
2. It hands the session to our server, which checks it with Supabase and stores it in an HttpOnly cookie. The browser keeps nothing.
3. Sign-up, the reset email, Google, email links, refresh and sign-out all run on our server.

Sign-up on our server shares an allowance too, but the email limit is already a smaller shared one (2 an hour now, 30 with our own domain, V113).

This becomes **ADR-0054**, which replaces ADR-0023 §2 only. Rejected as well: signing in through `apps/api`, which could hold the secret key. The API would have to trust an address our web server reports, and proving that needs a secret in the web app.

## Decisions

**Confirmed by the user (2026-12-24)**
- **D1** The answer above, as ADR-0054.
- **D2 New dependencies in `apps/web`:** `@supabase/ssr` 0.12.7 and `@supabase/supabase-js` 2.120.0 on the server, `@supabase/auth-js` 2.120.0 in the browser. The last two are the versions the API already uses. All MIT.
- **D3 A new API route, `GET /v1/me`:** the person's shops (id, name, role) and whether a WhatsApp number is connected (masked). Every signed-in page needs it, and nothing answers it today. It reads as the user under the existing RLS; no migration.
- **D4 The 15-minute rule accepts two more kinds of sign-in:** `email/signup` and `recovery`. Auth uses these names for email links on this flow (V252). Without them a new owner confirms their email, sets up the shop, and is at once told to sign in again. The 15 minutes stay (SEC-10).
- **D5 Four changes to approved screens:**
  1. **Password hint.** It says "with letters and numbers"; the real rule also wants a capital and a symbol. New: "8 or more characters, with a small letter, a capital letter, a number and a symbol".
  2. **Receipts.** "Connected" and "Create your account" invite receipts, which the bot can't read until B14 (fault 23). Leave them out until then.
  3. **Connecting from a computer** (fault 21). On wide screens the card adds Kitabo's number and a QR code. Scanning it opens WhatsApp with the message written. New dependency `uqr` 0.1.3 (MIT, no dependencies, runs on the server, 0 KB sent).
  4. **"Get a code" card**, for someone who opens Connect with no live code. It is the "expired" card with other words.

  You see pictures of 3 and 4 at step 9, before they count as done. Figma is updated after your yes.

**Defaults picked**
- **D6 A busy minute never signs anyone out.** `auth-js` deletes an expired session when Supabase answers "too many requests" (V253). Our proxy refreshes 10 minutes early, and removes the cookie only when Supabase says the session is really gone. Otherwise the page says "Try again in a minute".
- **D7 Session cookie:** HttpOnly, Secure, SameSite=Lax, whole site, kept 30 days after the last use. Any response that sets it is marked `private, no-store`.
- **D8 Email links use PKCE,** so nobody can slip a person into someone else's account with a prepared link. The price: the link must open in the browser that asked. In another one, sign-up says "Your email is confirmed. Sign in to go on", and a reset says "Open the link in the same browser where you asked for it, or ask for a new one here".
- **D9 Nothing on our screens tells whether an account exists** (Q52, our half). "Check your email" is the same for a new and a known address, and so is the reset page. Someone calling Supabase directly can still find out; that waits for the CAPTCHA (L1).
- **D10 The connect code survives a reload.** Phones drop the tab while the owner is in WhatsApp, and a new code would cancel the one they just sent. The code is kept for its 10 minutes in an HttpOnly cookie, limited to `/connect`. The database still stores only its hash.
- **D11 The page checks the connection every 3 s, only while it is on screen,** and at once when the owner comes back from WhatsApp. "Check again" is a link, for when JavaScript fails.
- **D12 "New password" opens only within 15 minutes of a reset link.** Someone holding an unlocked phone can't change the password from an old session.
- **D13 "Continue with Google" is a plain link** to a route of ours. Our CSP would block a form that ends on another site.
- **D14 After signing in:** no shop → setup; owner or accountant → Home; staff → Transactions. A `next` address is followed only if it is on our own short list.
- **D15 The browser may contact Supabase but no longer the API** (CSP `connect-src`). The terms and the privacy notice stay links to the API's public text pages.
- **D17 The proxy refreshes with one plain request, not with auth-js,** which deletes the session when Supabase is busy and retries for 30 s when it is down (V253). The cookie holds tokens only, no name or email (`encode: "tokens-only"`).
- **D18 The web app reads its settings when it runs,** so one build serves both kinds of browser test. It refuses to start unless the Supabase key begins with `sb_publishable_`.
- **D16 Password sign-in needs JavaScript.** Google, sign-up, reset and setup work without it. The page says so when it is off.
- **D19 The email shown on "Check your email" travels in an HttpOnly cookie** kept one hour and limited to that page, never in an address, where it would be logged (invariant 12).
- **D20 Three exact addresses for coming back:** `/auth/callback/signup`, `/auth/callback/reset` and `/auth/callback/google`. Each failure can then say the right thing, and Supabase's list needs no wildcard.
- **D21 `/signin?again=1` shows the form to someone already signed in.** Connect needs it for the 15-minute rule; without it they would bounce straight back.
- **D22 "Send the link again" waits a minute, by our own clock.** Supabase's pause applies only to an address that has an account, so passing it on would give the account away (D9).
- **D23 After a reset request the person sees "Check your email" too,** with words of its own: "If … has an account, look there for a link. It works for 1 hour, in this browser only." Figma has no frame for it, so it is shown at step 9.
- **D24 The plain Home is the approved "Home / P Nothing yet"** (79:713), without the receipts row (D5.2). Its button is "Connect your WhatsApp" until a number is connected. "Open WhatsApp" after that waits for F05: only the API knows the bot's number.
- **D25 The other places say "This page isn't ready yet"**, from one component, `src/shell/coming-page.tsx`, with a small page for each, so no menu link leads to "not found". A feature replaces its own small page. Someone whose role has no such place goes to where they land. An accountant can't connect a number, so Connect sends them to Home.
- **D26 The web reaches the API preview through Vercel's Trusted Sources** (user, 2026-12-26; V258). `callApi` passes on the short-lived pass that Vercel puts on each request, so `apps/web` still holds no secret and the API preview stays closed. Rejected: the bypass key (a secret in the web app) and an open preview.
- **D27 The web app names its region, `fra1`, in `apps/web/vercel.json`.** Without it Vercel would run it in Washington, and ADR-0054 counts on both apps being in Frankfurt.
- **D28 The two email-link messages name the browser, not a phone** (user, 2026-12-26). People also use Kitabo on a computer, and what counts is the browser (D8, D23). Changed in the app, its test and Figma 251:1214.

## Context

- Invariants touched: 1 (person and shop only from the verified token), 2 (no secret in web), 11 (the token is checked before use), 12 (email, code and tokens never logged).
- ADRs: 0001, 0004, 0023, 0024, 0052; new: 0054. `flows.md` §4 changes with it.
- Threat model: TB3; SEC-09 (finished here), SEC-10, SEC-12, SEC-14, SEC-21.
- Facts: V113, V115, V118, V120, V237, V250–V254; Q51, Q52, Q115, Q116.
- Area rules: `.claude/rules/design.md`, `.claude/rules/api.md`.
- Design: DESIGN.md; a11y-spec "Error sentences" and the F04 row; report.md faults 21, 23.
- Figma `NzSyyzAwgFzot9Ou5fzCCA`, page `11 Account`, section 103:43. Run `create_session` first.

| Screen | Frames |
|---|---|
| Sign in | 103:44, 103:147, wrong password 103:229 |
| Create account | 103:326, 103:397 |
| Check your email · Reset · New password | 103:470 · 103:507 · 103:546 |
| Set up your shop | 104:219, 104:317, long text 104:393, errors 205:42 |
| Connect WhatsApp | waiting 104:472, confirming 104:564, connected 104:615, sign in again 104:676 |

- Skills: `figma-design-to-code`, `vercel-react-best-practices`; at the end `design:accessibility-review` and `web-design-guidelines`.
- Next 16.5.3 docs, in `apps/web/node_modules/next/dist/docs/app/`: `guides/forms.md`, `guides/data-security.md`, `guides/authentication.md`, `api-reference/file-conventions/{proxy,route}.md`.
- Code to reuse: `apps/web/src/ui/{button,text-field,choice,icon-button,page-frame,confirm-dialog,states}.tsx`; `apps/api/src/system/{account/setup-routes,whatsapp/connect/routes}.ts`; `apps/api/src/middleware/fresh-session.ts`; test plumbing in `apps/api/test/db/helpers.ts` and `apps/api/test/system/db/web-accounts-e2e.test.ts`.

## Design

- **Principle:** keep the credential where scripts can't reach it, and let each limit count the right person.
- **Data:** no migration.
- **Contracts:** `MeResponse { shops: [{ business_id, name, role }], whatsapp: { connected, phone_masked } }`.
- **Addresses:** `/signin`, `/signup` (already in the bot's replies), `/check-email`, `/reset`, `/new-password`, `/setup`, `/connect`, `/home`; routes `/auth/google`, `/auth/callback/<signup, reset or google>`, `/connect/status`.
- **Where:** `apps/web/src/server/` holds the session, the API client and the page guard, marked `server-only`, so a browser part that imports them fails the build. `apps/web/src/account/` holds the forms.
- **API client:** one function takes a path and a contract schema, adds the person's token, waits at most 10 s, and returns data or a known error code. `zod` stays on the server.
- **Page guard:** every signed-in page and every action checks the session itself. The proxy only refreshes. Next warns that a proxy alone can be bypassed when a page moves.

**Flows**
1. **Sign up:** form → server → Supabase sends the email → "Check your email" → link → `/auth/callback` swaps the code for a session → setup.
2. **Setup:** form → server → `POST /v1/account/setup`, then `POST /v1/whatsapp/connect` → code cookie → `/connect`. `already_set_up` goes to Home, so a double tap is harmless.
3. **Connect:** `/connect` shows the live code. `/connect/status` answers waiting, confirming, connected, declined or expired. Each change is announced once.
4. **Sign in:** as in "Who calls the API". Signing in again ends the session it replaces.

**When something fails**

| Failure | What the person sees |
|---|---|
| Wrong email or password | "That email or password isn't right. Try again, or reset your password." for both cases |
| Right password, email not confirmed | "Check your email", with "Send the link again" |
| Link used, too old or from another browser | A plain sentence and the next step (D8) |
| Email limit reached | "We can't send an email right now. Try again in an hour, or continue with Google." |
| Too many codes | "Too many codes. Try again in 15 minutes." |
| Setup saved, code failed | The shop exists; `/connect` offers "Get a code" |
| API or Supabase down | What failed and "Try again". The session stays |
| Offline | The Offline banner; the form keeps what was typed |

## Cost

AI: USD 0. WhatsApp: 0 while building; the live check is a few free replies inside the 24-hour window. Email: 2 or 3 to your own address, within 2 an hour.

## Steps

- [x] 1. ADR-0054 and its index row; flows §4, BUILD_PLAN and CLAUDE.md "Identity" and "HTTP" lines; SEC-09 and SEC-21 rows (check: no living document still says the browser calls the API)
- [x] 2. API: `GET /v1/me` and the two sign-in kinds (check: owner, staff, person with no shop, and another shop's member, on local Supabase; a real email-link session passes the 15-minute rule, and one 15 min + 1 s old doesn't)
- [x] 3. Web server side: env, session cookie, refresh in the proxy, API client, page guard, CSP (check: cookie flags read from the response; a 429 on refresh keeps the cookie; a dead session clears it; no token, email or code in captured logs)
- [x] 4. Test servers: a small stand-in for Auth and the API for `pnpm test:web`, so CI needs no Docker there (check: the F02 tests still pass)
- [x] 5. Sign in, with "Show password" and Google (check: 25 KB client only after a tap; a tap before the JavaScript is ready never puts the password in the address; the wrong-password message is announced)
- [x] 6. Create account, Check your email, `/auth/callback` (check: new and known address give the same page; the link in a second browser; a used link)
- [x] 7. Reset and New password (check: an old session can't open New password; other sessions end after the change)
- [x] 8. Set up your shop (check: both error sentences; longest name; double tap; consent never ticked in advance)
- [x] 9. Connect: all states, reload, expiry, sign in again, computer version (check: a reload keeps the code; the code is read letter by letter; **stop: pictures of D5.3 and D5.4 for your yes**, then Figma)
- [x] 10. Plain Home, sign-out, where each role lands (check: Back after sign-out shows no signed-in page; `next=//evil.example` goes Home)
- [x] 11. Real chain on this machine: browser → web → API → local Supabase, with the confirmation email read from Mailpit (check: sign up to "Connected" in one test, added to CI's `db` job)
- [x] 12. Screenshots beside Figma at 390 and 1280 px; large text, 320 px, axe, page weight, Lighthouse ≥ 90 on Sign in and Connect
- [x] 13. **Live, each part with your yes:** the redirect address in hosted Auth, two public settings on Vercel, how the web reaches the protected API preview, a deploy, then sign-up, Google and Connect on your phone. All checked but sign-up, which `pnpm test:chain` covers; Connect ran from a computer with the phone's WhatsApp
- [x] 14. Break tests, full checks, close-out (the Result waits for step 13)

## Files

- Create: `docs/adr/0054-web-server-calls-the-api.md`; `packages/contracts/src/me.ts`; `apps/api/src/routes/me.ts` and tests; `apps/web/src/server/**`; `apps/web/src/account/**`; pages and routes under `apps/web/app/`; `apps/web/e2e/account*.spec.ts` and the stand-in server; a config for step 11; `design/f04/*.png`.
- Change: `apps/api/src/{app,db}.ts`, `apps/api/src/middleware/fresh-session.ts`; `apps/web/{proxy.ts,package.json}`, `apps/web/src/{csp,env}.ts` and tests; `playwright.config.ts`, `scripts/test-web.mjs`, `.github/workflows/ci.yml`, `.env.example`, `pnpm-lock.yaml`; docs.

## Acceptance criteria

- WHEN a script runs on any page THEN it can't read the session.
- WHEN a new owner confirms their email in the same browser and sets up within 15 minutes THEN they reach the connect code without signing in again.
- WHEN an email already has an account THEN sign-up looks the same as for a new one.
- WHEN the owner returns from WhatsApp, even after the tab was dropped THEN the page shows where the connection stands, with the same code.
- WHEN Supabase or the API is busy or down THEN nobody is signed out.
- WHEN a person signs out THEN their refresh token stops working.
- WHEN a page is opened without a session THEN it goes to Sign in and back to that page afterwards.

## Verification

- In parallel: `pnpm lint`, `pnpm typecheck`. Then `pnpm test`, `pnpm test:web`, `pnpm test:api-db`, `pnpm --filter @kitabo/api build`. `pnpm db:test` stays as it is (no migration).
- **Breaks, each restored after:** (a) HttpOnly off → the cookie test fails; (b) take the shop from the form instead of `/v1/me` → another person's shop gets 404 and the test fails (invariant 1); (c) a secret-key name in `apps/web` → lint fails (invariant 2); (d) skip the check of a handed-over session → a forged one is stored and the test fails (invariant 11); (e) log the callback address → the log test finds the code (invariant 12); (f) drop `email/signup` from the 15-minute rule → step 11 fails.

## Risks and open questions

- **Until there is a domain** (Q51), only your team's addresses get emails, and only listed testers can use Google. F04 works, but outsiders can't sign up yet.
- **Someone can use up our server's refresh allowance** (Q115). D6 keeps people signed in; the real fix is decided in L1 and L2.
- **iPhone mail apps** may open a link in another browser (Q116). D8 covers it in words. When custom SMTP unlocks the email templates (V251), a different kind of link removes the problem.
- **The API preview is behind Vercel's protection.** Our web server can't reach it without a bypass key or an open preview. Step 13 asks you which.
- **B25 is being built at the same time** and also adds routes to the API. Whoever merges second takes the other's changes to `app.ts` and `db.ts`.
- Chrome only, as in F01 and F02. A screen reader and a real cheap phone are checked by hand before launch.

## Progress

2026-12-24 · session 210 · F02 confirmed on `main` (PR #37, merged during this session); frames read; Auth's email links tried on local Supabase (V252); plan written, approved by the user the same session, all of D1–D5.

2026-12-26 · Steps 3 and 4 built before step 2 was ticked: Windows had reserved ports 54311–54410 after a restart, so local Supabase couldn't be reached. Step 2's code is written; its database test passed on 24 Dec before the last filter restore and must run once more. Step 3: 6 unit files, 236 passed. Step 4: `pnpm test:web` 103 passed.

2026-12-26 · Step 5: `signin.spec.ts` 20 tests, plus axe, tap size and page weight on `/signin` (6.9 KB of our own; auth-js comes on first use of the form). Beside frames 103:44 and 103:229 at 390 px: the same, but for Google's label, 7 px narrower in Google's own font. The stand-in had to send `X-Supabase-Api-Version`, as the real Auth does; without it auth-js finds no error code. Run on ports 3110 and 3190 because another session was testing, so the whole `pnpm test:web` still has to run.

2026-12-26 · Step 6: `signup.spec.ts` 10 tests, one without JavaScript; axe, tap size and weight on `/signup` (7.7 KB). Beside frame 103:470: the same. The rule for passwords, and the 72-character limit, were read from local Auth's own answers. Found on the way: Next hands a redirect back to a form as an error, so Sign in set "can't be reached" for a moment after a good sign-in; one shared `useForm` now passes redirects on.

2026-12-26 · Step 7: `reset.spec.ts` 6 tests (890 s after the link opens New password, 901 s does not, and the time is checked again on saving); axe, tap size and weight on `/reset` (8.0 KB). Beside frames 103:507 and 103:546: the same, but for the agreed password hint.

2026-12-26 · Step 8: `setup.spec.ts` 9 tests. Beside frames 104:219 and 205:42: the same. "Read the terms" opens in a new tab, so nothing typed is lost. Two of the nine failed once by running out of time while the machine was busy, then passed twice.

2026-12-26 · Step 2: `pnpm test:api-db apps/api/test/db/` 11 passed, then `fresh-session` 4 passed once its mail port was set (15 in all). Another session keeps local Supabase on ports 5532x while Windows holds 5432x; no file changes: `SUPABASE_API_PORT=55321 SUPABASE_DB_PORT=55322 SUPABASE_LOCAL_SMTP_PORT=55324` before the command is enough.

2026-12-26 · Step 9 built, **not ticked: waiting for the user's yes** on `design/f04/connect-computer.png` (D5.3), `connect-get-a-code.png` (D5.4) and `check-email-after-reset.png` (D23). `connect.spec.ts` 12 tests; axe finds nothing on Set up and Connect (2 of 2 runs). Beside frames 104:472, 104:564, 104:615 and 104:676: the same, but for the agreed receipts text. This Chrome has no QR reader, so the QR code still has to be scanned once with a real phone. After the yes: draw the three in Figma. The four places in the bar answer 404 until step 10.

2026-12-26 · Step 9 approved: the user said yes to all three pictures and scanned the QR code with a phone (it opened WhatsApp with "Connect 6RMK-JVNN"). In Figma, page `11 Account`: `Connect WhatsApp / W Waiting` 251:1069, `/ P Start` 251:1158, `Check your email / P After a reset` 251:1208. The Connect-code card (39:364) has two new variants, Start and Waiting on a computer. The password hint and the receipts text (D5.1, D5.2) are corrected on Create account, New password and Connected.

2026-12-26 · Step 10: `home.spec.ts` 9 tests: each role lands where D14 says and every menu link opens; after Sign out, Back twice shows only Sign in, and another open tab stops working at its next tap. Axe, tap size, weight, Connect, Set up and Sign in again: 76 passed. Our own JavaScript: Home 6.5 KB, Connect 11.2 KB, Transactions 6.5 KB (limit 20).

2026-12-26 · Step 11: `pnpm test:chain` 1 passed (20 s), and in CI's `db` job. Browser → web → API → local Supabase, emails from Mailpit; only Meta is played, by `apps/api/test/system/chain/server.ts`. A 72-character password, sign-up to "Connected", sign in again, reset, and neither log holds the address, a password, the code or a token. **Break (f):** without `email/signup` in the 15-minute rule it fails at "set up the shop, and get a code"; restored. Local Auth lets a link return to any port of its own site's host, and sends any other site to the site address, so `config.jsonc` needed no change; the hosted list still needs the three exact addresses (step 13).

2026-12-26 · Step 12: Lighthouse mobile, median of 3: Sign in 99 (99, 98, 99), Connect 92 (96, 92, 89, falling while another session loaded the computer; `node scripts/lighthouse.mjs connect --signed-in`). Connect loses its points on blocking time (230–440 ms). An earlier 98 for Connect was wrong: after run 1 the browser had lost the cookie and Sign in was measured. The script now signs in before each run, and fails when it ends on another page. Every new page is in the shared checks: large text, wide spacing and 40% longer words at 320 to 1280 px, axe, tap size (40 passed); weight in step 10. Pictures beside Figma at 390 and 1280 px were compared as each page was built.

2026-12-26 · session 211 · `main` (B25) merged into this branch, locally; five files conflicted, all by both sides adding lines. The first full `pnpm test:web` found two faults that the per-step runs had missed, both fixed:
- Google's button font was preloaded on every page (V256). It now has `preload: false`.
- `app/[place]` caught every wrong address, and the not-found page was empty without JavaScript (V257). Each place now has a small page of its own (D25).

2026-12-26 · Step 14, all on the merged code: lint and typecheck exit 0; `pnpm test` 146 files / 2,900 passed; `pnpm test:web` 193 passed; `pnpm test:api-db` 22 files / 91 passed; API build exit 0; `pnpm test:chain` 1 passed. **Breaks:** (a), (b), (d) and (e) in one build, 4 of 4 tests FAIL, each at its own check; (c) lint and `check-service-role.mjs` both exit 1; (f) in step 11. All restored. Break (b) had no test that could catch it, so `connect.spec.ts` got one: a form that names someone else's shop.

2026-12-26 · session 212 · Step 13, parts 1 to 3 done, each with the user's yes; **nothing pushed yet**. The branch's fixed address is `kitabo-web-git-f04-sign-in-aaron-francis.vercel.app` (V259).
- **Part 1, hosted Auth (user, dashboard):** the three exact callback addresses added. From outside, a made-up link returns to each of the three; `/evil` on the same host and `evil.example` go to the Site URL.
- **Part 2, `kitabo-web`, Preview only:** `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` added; `NEXT_PUBLIC_API_URL` pointed to a build of 14 Dec and now points to this branch's API. **Production has no Supabase settings: add them before merging, because a merge deploys the public site.**
- **Part 3, `kitabo-api`:** Trusted Sources lets in `kitabo-web`, preview to preview; Vercel's login stays on (D26). Proven only once deployed.
- Checks: lint and typecheck exit 0; `pnpm test` 146 files / 2,901 passed; `pnpm test:web` 193 passed.
- **For the phone check:** hosted Auth has 1 account (the user's), with a shop. A true sign-up needs a second address that is in the Supabase team (V113).

2026-12-26 · session 212 · Step 13, part 4 done with the user's yes: `f04-sign-in` pushed at `f7806f1`, no pull request. Web `dpl_GDrsvY1CSrPQAQvuN2nF9P3CXDNP` and API `dpl_BprHDSBJb5o3eJeeDHzADWZrYkKb` READY, both `fra1`. Without a login both answer 302. API: `/health` 200 at that commit, `/v1/me` with no sign-in 401, unsigned webhook 401, foreign origin 403. `pnpm test:chain` 1 passed before the push. `/signin` 200 with its CSP; `/auth/google` returns to this branch's callback. **Still to prove:** the web reaching the API (needs a signed-in person), then the phone check.

2026-12-26 · session 212 · Step 13, part 5 under way (the user's own account, in Chrome on a computer, not a phone; disconnecting the number is approved **once sign-in works**, not done yet). The user gets past Vercel's login with a share link that ends 27 Dec, 04:08 UTC.
- **Google sign-in works live,** and Home shows the shop's name, so the web reaches the protected API through Trusted Sources (D26 proven).
- **Reset by email:** the mail arrived, and hosted Auth accepted the link at 05:22:43 UTC (a `recovery` session). But Chrome covered `/auth/callback/reset` with a red "Dangerous site" page (Q117), so New password was not seen. No warnings or errors in our logs.
- **Left:** the warning, a new password, a password sign-in, then disconnect and Connect.

2026-12-26 · session 212 · Step 13, part 5 finished **from a build on this computer** (the user's choice, because Chrome's red page covers the Preview address, Q117, on their phone too). `http://localhost:3000` ran this branch with hosted Auth and the branch's real API preview; a small forwarder outside the repo held the preview's pass, so `apps/web` still had no secret. One temporary address was added to hosted Auth: `http://localhost:3000/auth/callback/reset`. Times are UTC, from hosted Auth's and the API's logs.
- **New password:** link opened 05:41:58 with no red page; one password refused (422) at 05:42:12, the next saved at 05:42:47; Home showed the shop.
- **Password sign-in:** signing out ended the session; `grant_type=password` 200 at 05:43:49.
- **Connect:** the number was disconnected at 05:44:40 with `wa_disconnect`; a code from the page at 05:45:31, scanned with the user's phone; Yes in WhatsApp at 05:45:59; the page turned to "You're ready to start" by itself. One number linked, `whatsapp.connected` in the audit log.
- **D28** built: `pnpm lint` and `typecheck` exit 0; `pnpm test` 146 files / 2,901 passed; `pnpm test:web` 193 passed; `pnpm test:chain` 1 passed. Committed, not pushed.
- **Cleaned up:** the user signed out (0 sessions left) and removed the temporary address; from outside, hosted Auth refuses it again and still accepts the three Preview ones. The local app is stopped.

2026-12-26 · session 212 · **Merged with the user's yes: PR #40, `3b2c9c2`.** Its first run failed typecheck on a clean copy (`next-env.d.ts`); fixed in `bf856b5`, then every check passed. Production: web `dpl_BgUUPRhz11j6rSC76i9RDfhT1J8K` and API `dpl_EGsHTQgxs5gLNziGunZrJk9sScQv` READY, both `fra1`.
- **From outside:** API `/health` 200 at `3b2c9c2`; `/v1/me` and Connect without a sign-in 401; Sign in, sign-up and reset 200; Home and Connect send a visitor to Sign in; `/preview` 404; hosted Auth accepts the three public callback addresses.
- **By the user, in Chrome on a computer:** password sign-in (06:10:47 UTC) and Google twice (06:11:30, 06:11:40) on `kitabo-web.vercel.app`, no red page.
- **Reset link there: not checked yet.** The third email within an hour was refused (429, V113), and the page said so.

## Result

**2026-12-26, session 212.** Sign-in is deployed on Preview from `f7806f1`, and every live check but sign-up has passed. It was merged the same day (PR #40) and is live on `kitabo-web.vercel.app`.

| Live check | State |
|---|---|
| Three callback addresses in hosted Auth, others refused | works |
| Web reaches the protected API with no stored key (D26) | works: Home shows the shop's name |
| Google sign-in | works |
| Reset email and its link | works; on the Preview address Chrome's red page covers it (Q117) |
| New password, password sign-in | work, from a local build against hosted Auth and the API preview |
| Connect WhatsApp from the web page | works, from the same local build: QR code, Yes in WhatsApp, page follows by itself |
| Public site: password and Google sign-in | work, no red page |
| Public site: the reset link, and a new Connect code | not checked yet |
| The web pages on a real phone | not checked; the phone only scanned the code and said Yes |
| Sign-up and shop setup | not checked live, by the user's choice of account; `pnpm test:chain` covers them |

**Evidence:** lint and typecheck exit 0; `pnpm test` 146 files / 2,901 passed; `pnpm test:web` 193 passed; `pnpm test:chain` 1 passed; the rest is in Progress.

**Production settings:** Production got its settings on 2026-12-26 with the user's yes, read back equal: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` on `kitabo-web`, and `WA_BOT_NUMBER` on `kitabo-api`, without which Connect shows an error. The bot itself still answers from Preview, on the same database. Q110's branch (PR #39) also changes `docs/facts.md`, `memory.md` and `sessions.md`, so whoever merges second fixes those three.

## What we learned

- Vercel lets one project into another's protected previews with a short-lived pass, so "no secrets in the web app" also holds on Preview (V258).
- Every push deploys both apps, and a branch keeps one address (V259). Sign-in needs exactly that: a fixed address for hosted Auth's list.
- A tester needs no Vercel account: a share link gets a browser past Vercel's login (checked on a computer, not a phone), on the pages Google and an email link return to as well.
- Chrome can call a new sign-in page dangerous (Q117). Check for it on the first public address, before a shop owner sees it. The warning belongs to the address: the same screens opened normally on `localhost`.
- Typecheck can pass here and fail on GitHub: `next-env.d.ts` is generated and git-ignored, so a clean copy lacks it (PR #40's first run). `apps/web/tsconfig.json` now names Next's image types itself.

## Next session

"Start F05 (Home). First ask me whether the reset link opened on kitabo-web.vercel.app without Chrome's red page, and record the answer in Q117."
