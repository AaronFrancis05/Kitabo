# D1 · Research moodboard

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Lets start on the Frontend" → frontend code is blocked by Gate D2, so the user chose to start Stage D with D1 (s87).
**Builds on:** A3 flows (FigJam board) · **Gate:** none (feeds Gate D1 at D2) · **Branch:** `d1-research-moodboard`

## Goal

A moodboard that the user and the next design sessions can point at: real reference screens for the four areas Kitabo has to design, each with a short note on what to borrow and what to avoid. D2 deals three directions from it, so the directions grow out of evidence and the user's taste rather than defaults.

## Out of scope

- Directions, palette, type and PRODUCT.md: D2 (Gate D1).
- Figma variables, icons, components, screens: D3–D6. They need a Figma **design** file; the FigJam board can't hold variables or components (decided at D2).
- Any repo code under `apps/web`, `packages/tokens` or `packages/icons` (Gate D2).

## Decisions

- **Figma home:** a new page `00 Research` on the existing FigJam board `7bbxr5Yb5pv5OzlnRWIW6n` (the Stage A system design board), because the user chose it (s87). The Stage A pages stay untouched.
- **Areas:** all four, as the user picked (s87): (1) landing page + brand, (2) dashboard + transactions, (3) review + proof + sharing, (4) sign-in + WhatsApp messages.
- **User references:** the 8 items under Context (s87). They're placed first, because they anchor the user's taste. Each gets borrow/avoid notes, because 3 of them carry elements the no-slop rule forbids.
- **Areas get a 5th section, Components (MUI),** because the user named the repo: Data Grid, date pickers, chips, steppers, dialogs and similar, captured from MUI's docs.
- **Capture tool:** headless local Chrome (`chrome --headless=new --screenshot --window-size=…`), no new dependency (BUILD_PLAN §1). Desktop 1440×900; phone 390×844 where the reference is a phone screen.
- **Count:** about 6 gallery references per area (~24) plus the 4 user references. Default, because more than ~30 dilutes a moodboard and costs context.
- **Storage:** captures are third-party copyrighted images, so they stay **out of git**: `design/research/captures/` (git-ignored). A committed `design/research/manifest.json` records each one (id, area, source gallery, URL, date captured, viewport, keep/drop, note). Figma holds the uploaded copies.
- **Capture route after the probe (V139):** most gallery grids are blocked or need a login, so each area uses real product pages plus one or two Dribbble search grids (one capture shows a dozen shots for the user to point at). Dribbble shots are downloaded as their full `og:image`.
- **Sources:** free galleries only (BUILD_PLAN §1: Land-book, Lapa Ninja, One Page Love, SaaS Pages, The UI Index, Design Details, Collect UI, Refero free tier, NicelyDone previews, Dribbble, Behance). Not Mobbin. If a site blocks headless Chrome, the fallback is a screenshot from the user.

## Context

- Invariants touched: none (no data, no code). Product rules apply to the notes: no fake logos, testimonials or stats; nothing that implies features Kitabo doesn't have.
- ADRs: none.
- Doc sections: BUILD_PLAN §1 (references), §6 Stage D (D1 row, "What makes Kitabo stand out").
- Area rules to read by hand: `.claude/rules/design.md` (No AI slop, Gates and skills).
- Skills: `design-taste-frontend` (its gallery study and direction library, for areas 1–2) and `impeccable` (for areas 2–4); `figma-use-figjam` + `figma-use` before any `use_figma` call; `create_session` first.
- **User references (s87).** The user gave 5 images, 2 Dribbble shots and 1 repo. The images were pasted into the chat; step 2 copies them into `design/research/captures/` as `user-01…05`.
  1. `user-01`, image: a generic bookkeeping landing page. Forest green on cream, serif display headline, laptop and desk photo, a white dashboard card in the hero. **Borrow:** palette, serif headline, the product card set into a photo. **Avoid:** its fake logo bar (Microsoft, Google, Stripe and others), "Trusted by 10,000+", stock testimonials with stars (design.md, No AI slop).
  2. `user-02`, image: Mercury, Books Details (via Mobbin). **Borrow:** quiet sidebar, label/value settings rows, inline "Edit ›" links, lots of white space.
  3. `user-03`, image: Bonsai, Bookkeeping (via Mobbin). **Borrow:** profit-and-loss line chart over 4 summary figures (income green, expenses red), expense categories with % rings, a reports link list. **Avoid:** an upsell card with an invented saving ("Save $5,600").
  4. `user-04`, image: the Penpot landing page. A light, centred hero, large type, one accent colour, a pill announcement. Whether Penpot is a visual reference or a proposed tool is asked in s87.
  5. `user-05`, image: a Kitabo landing mock-up (AI-generated). **Borrow:** a Kampala shop owner on a phone, a "This week" UGX card that adds up (1,840,000 − 615,000 = 1,225,000), cards by business type, a heavy grotesk headline, deep green. **Avoid:** the invented testimonial ("Nakato Agnes"), "Join thousands…", features Kitabo doesn't have (stock tracking, typing records in "from your phone or computer"; Kitabo is zero-typing via WhatsApp), and AI-generated people as final imagery (BUILD_PLAN §1 needs licensed photos).
  6. Dribbble: [KROMA, sustainable ceramics website](https://dribbble.com/shots/27989822-KROMA-Sustainable-Ceramics-Botanical-Homeware-Website-Design) (earthy, botanical landing page).
  7. Dribbble: [Real Estate Sales Dashboard UI](https://dribbble.com/shots/27715773-Real-Estate-Sales-Dashboard-UI) (dashboard).
  8. Repo: [mui/material-ui](https://github.com/mui/material-ui). The user asked to "make use of necessary ui components and designs from this repo". It enters D1 as a components section of the board. **How** it's used (a dependency, its Figma kit, or patterns only) is a component-library decision: an ADR at D5, checked against the bundle budget (design.md, Quality bar) and asked in s87.
- **Taste summary (from the references above):** deep forest green on warm cream; a serif or heavy grotesk display face; real traders in real shops; quiet, airy sidebar dashboards; green for money in and red for money out.

## Design

- **Principle:** decide from evidence. Every later direction must trace back to a reference on this board, so taste choices are visible and reversible.
- **Flow:** probe galleries → capture user refs → pick and capture per area → upload to FigJam in 5 sections (User refs + 4 areas) → one note per reference (borrow / avoid) + one summary note per area → the user marks Keep/Drop → record in the manifest.
- **Failure modes:** a site blocks headless Chrome or shows a cookie wall → try the gallery's direct image URL; otherwise list it for the user to screenshot. A capture is blank or cropped → recapture with a longer `--virtual-time-budget`.
- **Trade-offs:** headless captures vs the Mobbin connector (richer flows, but not signed in and paid). FigJam vs a design file for D1 (FigJam is better for a loose board; the design file comes at D2).

## Cost

0 AI calls in Kitabo, 0 WhatsApp sends. Only this agent's own session usage. Figma: ~30 image uploads to the board.

## Steps

- [x] 1. Probe: capture one page from each gallery with headless Chrome; record which work and which block (check: a table of gallery → ok/blocked, saved as a V-row in docs/facts.md with the date). **Done (s87):** V139, 7 work, 4 blocked.
- [x] 2. Add `design/research/captures/` to `.gitignore`; create `design/research/manifest.json`; capture the user's 4 references (check: 4 rows, files present, not empty). **Done (s87):** captures folder ignored (`git check-ignore` prints the path); manifest rows for the 7 user references (5 pasted images, 2 Dribbble `og:image` downloads).
- [x] 3. Load `design-taste-frontend`, then pick and capture ~6 references for each of the 4 areas (check: manifest has ~28 rows, every row has a URL and date). **Done (s87):** 24 captures (5 landing, 5 dashboard, 5 review, 3 sign-in, 6 MUI); 31 manifest rows. Failed: Alethia (WebGL, blank), Meta WhatsApp docs (no response); Longbow shows a preloader only.
- [x] 4. `create_session` on the board; add page `00 Research` with 5 labelled sections; upload the captures (check: `get_screenshot` of the page shows 5 sections, every manifest row placed). **Done (s87):** page `00 Research` (node 25:1808), 6 sections, 31/31 images placed, 0 missing (use_figma return).
- [x] 5. One borrow/avoid note per reference and one summary per area, naming the Kitabo flows it informs (proof viewer, "balances match" badge, needs-your-help queue, OTP sign-in, WhatsApp buttons, expiring loan pack) (check: every reference has a note; screenshot of the page). **Done (s87):** 31 notes + 6 section takeaways (use_figma: 43 nodes changed, 0 missing); screenshot of the references section checked, no overlap.
- [x] 6. The user marks Keep/Drop on the board or in chat; record it in the manifest (check: every row has keep/drop). **Done (s87):** the user kept 4 in chat (green Keep stickies 32:1812, 32:1816, 32:1820, 32:1824) before finding the other 27 on page `00 Research` (the board opens on Page 1), then kept all 27 once they had the list. Manifest 31 keep / 0 drop / 0 empty. An earlier close-out had wrongly recorded the 27 as drop; corrected the same session.
- [x] 7. Close-out: context-map line for D1 → the page link; memory.md row `done` with the Figma node link as evidence (check: links resolve). **Done (s87),** after the correction: context map and memory.md D1 rows link page `00 Research` (node 25-1808).

## Files

- Create: `design/research/manifest.json`, this plan.
- Change: `.gitignore`, `docs/facts.md` (gallery probe V-row), `docs/context-map.md`, `memory.md`, `docs/history/sessions.md`.

## Acceptance criteria

- WHEN D2 starts, the board's `00 Research` page SHALL show the user's 4 references and ~6 kept references per area, each with a borrow/avoid note.
- No third-party capture SHALL be committed to git.

## Verification

- `git check-ignore design/research/captures/x.png` → prints the path (captures ignored).
- `node -e` count of manifest rows = number of images on the page (from `get_metadata`).
- Figma node link to `00 Research` + a `get_screenshot` of it.
- **Break check:** remove the `.gitignore` line → `git status --short design/` lists the captures → restore → it lists none.

## Risks and open questions

- Dribbble and some galleries may block headless Chrome (BUILD_PLAN §1 noted Dribbble blocked a plain fetch). Step 1 measures it.
- Reading many screenshots costs context; notes are written from Figma `get_screenshot` of each section, not from every image.
- The branch: B23's approved re-plan is still uncommitted on `b23-auth-otp`. Commit it before branching for D1, so the two don't mix.

## Progress

2026-12-22 · session 87 · D1 closed: the user kept all 31 references. Earlier the same session: correction, D1 reopened. Steps 6–7 had been ticked after the user kept 4 references, but the user hadn't seen the other 27 (page `00 Research`), so they are not reviewed yet. Earlier the same session: steps 6–7 ticked by mistake. Earlier the same session: steps 1–5 done in worktree `d1-research-moodboard`; waiting on the user’s keep/drop (step 6). Earlier: plan drafted; user references recorded (5 images, 2 Dribbble shots, MUI); waiting for approval and answers on MUI, Penpot, and where to build (a parallel session is building B23 in the same working tree).

## Result

The FigJam page `00 Research` holds 31 references in 6 sections (your references, landing + brand, dashboard + transactions, review/proof/sharing, sign-in + WhatsApp, MUI components), each with a borrow/avoid note. `design/research/manifest.json` lists them; the captures stay out of git.

**Kept (s87): all 31.** The user first kept 4 (`user-05`, `user-03`, `user-07`, `a3-docsend`) before finding the page, then kept every reference once they had the full list.

**What the board says for D2.** Most references agree on these points:
- Real traders photographed in their own world (`user-05`, `a1-mkopa`, `a1-moniepoint`, `a2-monzo-business`), never AI-generated people.
- Money set large, one figure per tile, figures that add up (`user-07`, `user-03`, `a1-wave`).
- Transactions grouped by day, amounts aligned right, an in / out / needs-review filter (`a2-dribbble-transactions`, `a5-mui-chip`).
- The proof beside the number (`a3-dribbble-receipt-scan`, `a3-dribbble-review-queue`, `a3-dext`).
- The loan pack as a tracked, expiring link (`a3-docsend`, `a3-dribbble-share-link`, `a5-mui-stepper`).
- Sign-in that tells you to look in WhatsApp (`a4-*`).
- Accessible behaviour from MUI or Base UI, with Kitabo's own look (`a5-*`, ADR at D5).

They pull apart on these points, so the 3 directions can differ here:
- Serif display on cream (`user-01`) or heavy grotesk on deep green (`user-05`, `a1-longbow`).
- A warm grid of rounded cards (`user-06`) or calm label-and-value rows (`user-02`, `user-03`).
- One very large statement (`user-04`), the product's own output (`a1-poetry-camera`: the WhatsApp summary), or a product phone in the hero (`a1-wave`, `a2-monzo-business`).

The avoid notes hold for every direction: no fake logo bars or user counts, no invented testimonials, no dark neon or 3D coins, no default Material blue, no dense multi-chart grids.

**Differed from the plan:** 31 references, not about 28. The user gave 7 plus the MUI repo, so a 6th section (Components) was added. Galleries mostly blocked headless Chrome, so Dribbble search grids and product pages replaced them (V139). Longbow captured only a preloader; Alethia and Meta's WhatsApp docs failed. D1 was built in a git worktree because B23 was being built in the main folder at the same time. Verdicts were first recorded wrongly: the 27 references the user hadn't seen were marked drop and D1 was closed; this was corrected the same session, and the user then kept all 31.

**Evidence:** V139; `git check-ignore design/research/captures/user-01.png` → prints the path; use_figma count → 6 sections, 31 images, 31 notes, 0 unwritten; manifest 31 rows, 31 keep, 0 drop, 0 empty; board note 32:1828 reads "Kept (s87): all 31 references"; break: ignore rule removed → 31 captures visible to git → restored → 0.

**One-pass prompt:** "Build the D1 moodboard on FigJam board 7bbxr5Yb5pv5OzlnRWIW6n in a git worktree. My 7 references are attached, plus MUI as a component source. Capture product pages and Dribbble search grids with headless Chrome (most galleries block it), one section per area, with borrow/avoid notes. Then send me the direct link to the page and list every reference in chat before asking which to keep."

## What we learned

A moodboard only helps once the user prunes it, and they can only prune what they can find. The board opens on Page 1 (the Stage A system design), so the user didn't see page `00 Research` and at first kept 4 from what had been named in chat. Give the direct page link (node-id 25-1808) and list every reference before asking for verdicts, and never record "not picked" as drop. When the user keeps everything, they are asking for a synthesis rather than a shortlist, so D2's directions have to come from where the references agree and where they pull apart.

## Next session

"Start D2 (PRODUCT.md + 3 directions, Gate D1) in the worktree `.claude/worktrees/d1-research-moodboard`. Read the D1 plan Result (all 31 references kept; where they agree and where they pull apart), BP §6 Stage D and `.claude/rules/design.md`. Run impeccable `init` for PRODUCT.md, then deal 3 directions with design-taste-frontend that share the board's common ground and differ along its tensions, and recommend the best one. Ask me where the Figma design file for D3+ should live."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

plan approved (s87); steps 1–5: V139; [`00 Research`](https://www.figma.com/board/7bbxr5Yb5pv5OzlnRWIW6n?node-id=25-1808) 6 sections, 31/31 images, 31 notes (use_figma count); manifest 31 rows; break: ignore rule removed → 31 captures visible to git → restored → 0; manifest 31 keep / 0 drop / 0 empty; board note 32:1828 (s87)
