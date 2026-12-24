# F01 · Tokens, fonts and icons

Status: done

**Request:** "Start the forntend development"
**Builds on:** D3, D4, D-review, B01, B06 · **Gate:** D2 (passed 2026-12-24) · **Branch:** `f01-tokens-fonts-icons`

## Goal

The web app gets the approved look in code: colours, type, spacing and motion as tokens read from Figma, Literata served from our own site, and the 54 icons as React components. Pages also get their security headers. Shop owners see no new screen yet; every screen from F02 on is built from these parts without a raw colour, font or size.

## Out of scope

- Buttons, sheets, badges, rows and the app shell: F02.
- Any real page. `/` stays a one-line placeholder until F03.
- Sign-in and the Supabase address in the CSP: F04. Proof images from signed URLs: F07.
- Fonts for the PDF report: B25 (PDFKit needs its own files, V227).
- Deploying the web app. Nothing is pushed or deployed in this plan.
- Changing Figma. All Figma calls are read-only.

## Decisions

**Confirmed by the user (2026-12-24)**
- **D1 Styling: CSS Modules + CSS variables, no Tailwind.** Built into Next, no dependency, no style tags to exempt in the CSP, and Figma's variables already carry CSS names (`var(--color-bg-page)`). Strongest rejected option: Tailwind v4, faster to write and used by most examples, but it adds a dependency and a second set of names beside Figma's.
- **D2 New dev dependency: `@playwright/test` 1.66.1** (Apache-2.0), exact version. It drives the Chrome already on this machine and on the CI runner (V233), so it downloads no browser. BUILD_PLAN already names Playwright for F-stage tests; F01 needs it to prove digit widths and the CSP. It never ships to users.

**Defaults picked**
- **D3 Figma is read into a committed snapshot,** `packages/tokens/figma.json`; a script turns it into CSS and TypeScript. Builds never call Figma. A test fails if the generated files don't match the snapshot.
- **D4 Only meaning-named tokens are exported** (`--color-bg-page`), with primitives resolved into them. A component can't reach for `stone/300`, because it doesn't exist in code.
- **D5 Font sizes and line heights are in `rem`,** spacing and radius in `px`, so text grows with the phone's own text-size setting (a11y-spec, line 8).
- **D6 Weights and letter spacing come from the 14 text styles,** because Figma has no variables for them. Each style becomes one class, such as `type-money-xl`; the four Money classes set `tabular-nums`.
- **D7 `Signal` values are TypeScript, not CSS:** label, icon and border per state. Labels are words that F13 translates. Figma's `state/waiting/label` has no code name; it is exported as `waiting`.
- **D8 Font: Literata variable, weight axis only, 52 KB (Latin), preloaded.** With optical sizes it is 110 KB. At 28 px and below the two differ by under 1%; at 48 px the smaller file runs 1.6% wider than Figma (V232). F03 may load the larger file for the landing page if its headlines need it.
- **D9 A second file, Latin Extended (43 KB), loads only when needed.** Luganda's `ŋ` isn't in the Latin file. `unicode-range` makes the browser fetch it only on a page that uses such a letter.
- **D10 Font files are copied into the repo with their OFL licence,** not installed from npm: two files, and nothing to update.
- **D11 Three drawings per icon (16, 20, 24)** are kept, because D4 simplified the 16 px ones by hand. `size` picks one. Icons are hidden from screen readers; the control that holds one carries the name.
- **D12 CSP with a nonce per request, as SEC-12 says.** The cost: every page is rendered on request, so none is cached at the edge. Next's hash-based alternative keeps caching but is marked experimental. F03 measures the landing page and reopens this if it misses its speed budget.
- **D13 Styles are strict too.** With no `unsafe-inline`, a `style="…"` attribute sent by the server is blocked, so lint bans the `style` prop and `dangerouslySetInnerHTML` in `apps/web`. Charts (F09) size bars with SVG attributes.
- **D14 HSTS without `preload`** until the domain is chosen (Q51, SEC-46).
- **D15 `/preview` shows colours, type and icons** for comparison with Figma. It returns 404 unless `KITABO_PREVIEW=1`. F02 adds its components to it.

**Made while building**
- **D16 (step 3)** `globals.css` has no blanket reduced-motion rule: DESIGN.md gives each moment its own still version, so each component carries it (F02).
- **D17 (step 6)** Our own `not-found.tsx`, because Next's 404 page uses `style` attributes, which the CSP blocks (V235). It is plain; Figma has no frame for it. Next's default error page isn't checked: F02 replaces it with the drawn error state.
- **D18 (step 8)** `@kitabo/tokens` also exports `colors` and `typeClasses`, for SVG attributes (charts) and the preview page.
- **D19 (step 9)** The repo-wide secret-key test gets 60 s: it took 4.8 s alone against a 5 s limit, and the icon files add to what it reads.

## Context

- Invariants touched: 3 (how money is shown). `apps/web` still holds no secret (2).
- ADRs: 0001 (allowed imports), 0024 (look), 0025 (motion).
- Docs: DESIGN.md; design/review/a11y-spec.md "Every screen"; threat model SEC-12, SEC-46.
- Facts: V36, V37, V48, V122, V130, V132, V134, V141, V231–V233.
- Area rules: `.claude/rules/design.md` (loads with `apps/web/**`).
- Next 16.5.3 bundled docs, in `apps/web/node_modules/next/dist/docs/app/`: `guides/content-security-policy.md`, `api-reference/file-conventions/proxy.md`, `api-reference/components/font.md`.
- Figma `NzSyyzAwgFzot9Ou5fzCCA`: `00 Foundations` (0:1), `01 Icons` (22:2; frames 24:2 and 30:133). Load the figma-use skill first.
- Code read: `apps/web/**`, `eslint.config.js`, `vitest.config.ts`, `.github/workflows/ci.yml`, `packages/domain/src/display.ts`.

**Read live from Figma on 2026-12-24:** 125 variables (Primitives 23, Color 34, Signal 13, Dimension 19, Typography 29, Motion 7), one mode each; 14 text styles; 3 elevation styles; 54 icon sets, 162 drawings, 134 KB of SVG text. D3 recorded 103 variables; D5 and D6 added the rest.

## Design

- **Principle:** one source, generated copies. Figma owns the values, the snapshot records them, and tests catch a copy that has drifted.
- **`packages/tokens`** (imports nothing internal): `figma.json` → `scripts/build.ts` → `src/tokens.css` (custom properties, type classes, elevation) and `src/index.ts` (signals, durations).
- **`packages/icons`** (imports nothing internal): `svg/<name>-<size>.svg` → `scripts/build.ts` → `src/icons.tsx`, one component per icon using `currentColor`. `LICENSE-phosphor` holds the MIT text.
- **Icon export:** `download_assets` gives one SVG per frame by URL, so the drawings don't pass through the chat. A script splits it by each variant's position, removes the page-colour rectangle it adds (D4), and swaps `#333231` for `currentColor`. Step 4 tests this on one frame first. If the split isn't exact, return the path data from the Plugin API in parts.
- **`apps/web`:** `proxy.ts` sets the CSP; `next.config.ts` sets the other headers on every route; `app/layout.tsx` loads the fonts and `tokens.css`; `app/globals.css` holds the reset, page colours, focus ring and the reduced-motion rule.
- **CSP:** `default-src 'self'`; `script-src 'self' 'nonce-…' 'strict-dynamic'`; `style-src 'self' 'nonce-…'`; `img-src 'self' data:`; `font-src 'self'`; `connect-src 'self' <API origin>`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`. Development alone adds `'unsafe-eval'`, inline styles and the reload socket.
- **Other headers:** HSTS, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` with camera, microphone and location off.
- **Failure modes:** a missing token name fails the build script. A font that doesn't load falls back to a system serif with matched metrics, so the page barely shifts. A page rendered without a nonce would have its scripts blocked; the browser test fails on any CSP error in the console.

## Cost

AI: USD 0. WhatsApp sends: 0. Figma: read-only calls. New runtime dependencies: none. New dev dependency: one (D2).

## Steps

- [x] 1. Playwright, `pnpm test:web`, and a first test that opens `/` on a production build (check: 1 passed; test names a missing Chrome clearly)
- [x] 2. `packages/tokens`: snapshot, generator, CSS and TypeScript (check: 125 variables accounted for; regenerating changes nothing; DESIGN.md's values agree; text pairs ≥ 4.5:1)
- [x] 3. Fonts, `globals.css` and the layout (check: `/` renders in Literata; the Latin Extended file is requested only when `ŋ` is on the page)
- [x] 4. `packages/icons`: export, split, generate (check: 54 icons, 162 drawings; every stroke 1.5 with round caps; no literal colour, `<rect>` background or image)
- [x] 5. Digit widths in the browser (check: "UGX 652,000", "UGX 111,111" and "UGX 300,000" equal at all four Money sizes; "UGX 150,000,000" at 36 px is ≤ 296 px)
- [x] 6. Security headers and CSP (check: header test; no CSP error in the console; an injected inline script doesn't run)
- [x] 7. Lint: `style` prop, `dangerouslySetInnerHTML`, raw hex colours, and the import rules for both packages (check: fixtures fail and pass as expected)
- [x] 8. `/preview`, compared with Figma at 390 and 1280 px (check: screenshots; differences listed; 404 without the flag)
- [x] 9. CI job for the browser tests, then the full checks and the break tests below
- [x] 10. Close out: facts, SEC-12 and SEC-46 rows, design.md, context map, memory.md, history

## Files

- Create: `packages/tokens/**`, `packages/icons/**`, `apps/web/proxy.ts`, `apps/web/app/globals.css`, `apps/web/app/fonts/*`, `apps/web/app/preview/*`, `apps/web/e2e/*`, `playwright.config.ts`, lint fixtures.
- Change: `apps/web/{package.json,next.config.ts,app/layout.tsx,app/page.tsx,src/env.ts}`, `eslint.config.js`, `package.json`, `pnpm-lock.yaml`, `.github/workflows/ci.yml`, `infra/docker/api.Dockerfile` (only if the new packages need it), docs at close-out.

## Acceptance criteria

- WHEN amounts with the same number of digits are stacked THEN their digits line up.
- WHEN a colour changes in the snapshot and the script hasn't been rerun THEN the tests fail.
- WHEN a page contains Luganda `ŋ` THEN it shows in Literata, and pages without it don't download the extra file.
- WHEN a script without the page's nonce is added to a page THEN the browser doesn't run it.
- WHEN a component uses a raw colour or a `style` prop THEN lint fails.
- WHEN the phone's text size is doubled THEN text doubles.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test`: 0 errors, all pass. `pnpm test:web`: all pass on a production build.
- `docker build -f infra/docker/api.Dockerfile -t kitabo-api .`: builds (two new workspace packages).
- Size report: first-load JavaScript, CSS and font bytes for `/`, as the baseline for F02 on.
- **Break tests, each restored after:** (a) remove `tabular-nums` → step 5 fails; (b) change one snapshot colour → drift test fails; (c) add `'unsafe-inline'` and drop the nonce → injected-script test fails; (d) set one icon stroke to 2 → icon test fails.

## Risks and open questions

- Next applies the nonce to its own tags. Whether everything Next 16.5.3 renders obeys a strict `style-src` isn't tested yet; step 6 shows it. If something needs inline styles, only `style-src` is relaxed, and I ask first.
- Checked in Chrome only. Safari and Firefox aren't covered until a later F feature.
- D12's cost on a slow connection is unmeasured until F03.

## Progress

2026-12-24 · session 205 · plan written after reading Figma live and measuring the fonts in headless Chrome. Approved by the user; steps 1–8 done and committed. Step 9: all checks and breaks pass; the Docker build failed here (network) and passes in CI. Step 10 done; the user approved the edits to CLAUDE.md, design.md and the context map, and the push.

## Result

**Shipped:** `packages/tokens` (125 variables, 14 text styles, 3 elevations), `packages/icons` (54 icons, 162 drawings), Literata served by us, base styles, a strict CSP and security headers, `/preview`, `pnpm test:web` with a CI job, and lint rules for raw colours and `style` props.

**Evidence**
- `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm test` 131 files, 2,467 passed. Run beside lint and typecheck, 2 older tests timed out; run alone, all pass.
- `pnpm test:web`: 20 passed on a production build (58.9 s).
- Tokens: the snapshot's checksum equals the one computed inside Figma (`b51309d5`, 142 entries).
- Icons against Figma's own render: difference 0.07 of the ink (median), 0.16 at worst; a wrong icon scores about 1.2.
- Screens: [390 px](../design/f01/preview-390.png), [1280 px](../design/f01/preview-1280.png).
- Breaks: (a) no `tabular-nums` and (c) inline scripts allowed → 6 failed (4 digit widths, the CSP header, the slipped-in script), 10 passed; (b) one colour changed → 3 failed; (d) one stroke at 2 → 1 failed. All restored and passing.
- `docker build`: passes in CI ([PR #36](https://github.com/AaronFrancis05/Kitabo/pull/36), job `docker`, 20 s), with `check`, `db`, `gitleaks` and the new `web` job (44 s). Here it failed 4 times on 2026-12-24, because the container couldn't download pnpm.
- Baseline download of an empty page: JavaScript 140.6 KB, CSS 1.7 KB, font 52.5 KB (V234).

**Differs from the plan:** the four decisions D16–D19. No Figma change, no new runtime dependency.

**Open for F02:** the page budget. React and Next leave about 9 KB of the 150 KB for a screen's own code.

## What we learned

- A checksum computed on both sides proves a hand-copied snapshot; reading it over doesn't.
- Counting shapes per drawing caught a wrong split at once (Figma renames repeated ids: `Size=16_2`).
- Test the pages the framework supplies too. Ours obeyed the CSP; Next's own 404 didn't.

## Next session

"Plan F02 (UI primitives and the preview route). F01 is done on branch f01-tokens-fonts-icons; check first that it is on main. Read .claude/rules/design.md, DESIGN.md, the F02 row of docs/context-map.md and design/review/a11y-spec.md. Settle the JavaScript budget first (V234). Stop for approval before building."
