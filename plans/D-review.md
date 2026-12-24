# D-review · Critique and accessibility review (Gate D2)

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Run the D-review (critique and accessibility review, Gate D2) in the worktree .claude/worktrees/d1-research-moodboard. D1–D7 are done. Draw the open shop menu first, after asking what staff see in it. Read .claude/rules/design.md, DESIGN.md and the Results of plans/D6-screens.md and plans/D7-whatsapp-flows.md. Plan it and stop for approval."
**Builds on:** D3–D7, ADR-0024, ADR-0025 · **Gate:** ends at Gate D2, which only the user passes · **Branch:** worktree `d1-research-moodboard`

## Goal

The user can decide Gate D2 with the evidence in front of them: every screen reviewed for how well it works and whether people with poor sight, one hand, a keyboard or a screen reader can use it, each fault ranked and linked, and the chosen faults fixed. Staff and accountants also get the Settings page their menu already opens.

## Out of scope

- Any code: `apps/web`, `packages/tokens`, `packages/icons` (F01 onwards, after the gate).
- Real keyboard, screen reader, zoom, speed and tabular-figure tests. They need a browser: F01, F02 and each F screen. This plan writes down what those tests must find (step 6).
- Contrast over the landing's real photos and film (F03, when the files exist), and Luganda copy (F13).
- The bot bug found in D7, Q62, Q63, and the invitation page (F12).

## Decisions

**User (s117)**
- **Staff and accountants see Settings and Sign out in the shop menu.** This confirms what s116 drew, so the menu isn't redrawn.
- **Draw Settings for staff and accountants before the review,** so the gate covers it.
- **The critique uses two sub-agents** that don't see each other's findings, as impeccable requires.
- **Stop after the report.** The user picks what to fix; Claude fixes and rechecks it; then the user decides the gate.

**Found while planning**
- **The menu is right, but two rows behind it are wrong.** On `Shop menu / P Staff` and `W Staff`, Kikuubo Packaging (t45) and 2567XXXXX418 (t42) say "Needs your help". Staff should see "Waiting for the owner" there (Q64), as `Transactions / P Staff` does. `check-figures.mjs` missed it because it doesn't compare badges.
- **An accountant can't connect WhatsApp.** ADR-0023 §4 and the built code (`CONNECT_ROLES` in `connect/routes.ts`) allow only owners and staff. So an accountant's Settings has no WhatsApp section, and their menu line becomes "Language, your account". This is a text change in the data; the accountant's menu has no frame of its own.

**Defaults (say so if you disagree)**
- **Four new frames, one more than I estimated in the question,** because the accountant's page differs: Settings `P Staff`, `W Staff`, `P Accountant`, and `P Staff, delete account`.
- **What the page holds:** WhatsApp (staff only), Language, Terms and Privacy notice, and Delete my account. No shop details, download, "Delete my data" or record of who opened files: those are the owner's (domain.md §2).
- **No claim that staff "agreed" to anything.** Consent is recorded only when a shop is created, and nothing decides what an invited person agrees to. The section is titled "Terms and privacy" and has the two links. New **Q69** asks F12 to decide.
- **Staff get the same 3 days to change their mind.** ADR-0027 gives the 3 days for both requests but describes only the owner's. The page says the shop's books stay, without their name.
- **`impeccable detect` can't run here:** it reads web markup, and there is none. A read-only Figma script does its job, and the report's first lines say so.
- **Our 44 px touch target stays,** even where WCAG AA asks for less.
- **320 px is tested too.** Our smallest frame is 360, but zooming a 1280 px screen to 400% leaves 320.

## Context

- Invariants touched (CLAUDE.md #): none in code. The frames must keep showing 12 (masked phones) and 14 (tax label), and staff must see no profit.
- ADRs: 0023 §4, 0024, 0025, 0026, 0027, 0028.
- Doc sections: dom §2; thr SEC-31; DESIGN.md whole; PRODUCT.md (Users, Accessibility).
- D6 plan: Result ("For D-review", "Not covered by the checks"). D7 plan: Result ("Found, not fixed").
- Facts and open questions: V130, V134, V135, Q62, Q64, Q67. Next free: V146, Q69, session 117.
- Area rules to read by hand: `.claude/rules/design.md` (this worktree's copy, not `main`'s older one).
- Skills: `impeccable` (`reference/critique.md`), `design:accessibility-review`, `design:ux-copy`, `figma-use` before any `use_figma`.
- Scripts: `design/d6/audit.figma.js`, `check-screens.mjs`, `check-figures.mjs`; `design/d7/check-figma.mjs`.
- Figma: file `NzSyyzAwgFzot9Ou5fzCCA`; shop menu `180:9133`, Settings `124:555`; pages `10`–`17`.

## Design

- **Principle:** separate judging from measuring, and judge before you measure, so numbers don't steer opinion.

### What gets reviewed
119 frames on pages 10–16 (115 now, 4 new) and 46 on page 17. The measurements cover all of them. The design reviewer looks at:

| Group | Frames looked at | People it is judged for |
|---|---|---|
| App: `10`–`13` | every P and W main frame, the staff and new-shop frames, every dialog, one of each Loading, Error and Offline kind, all S (360) | the owner on a cheap phone in daylight; a first-timer; a one-handed, interrupted user; a screen reader and keyboard user |
| Lender: `14` | all 5 | a loan officer who has never heard of Kitabo |
| Landing: `16` | all 3 | an owner arriving from a link |
| WhatsApp flows: `17` | all six flows in order | the owner; the bot's wording is fixed, so only order, length and dead ends are judged |
| Admin: `15` | all 5, briefly | one operator |

The report lists **every** frame as "looked at" or "measured only". Nothing is left unsaid.

### The two assessments
- **A, design review (sub-agent).** Gets the pictures, PRODUCT.md, DESIGN.md and the method. It isn't told about our known faults, our audit results or B. Returns scores for App, Lender and Landing (10 heuristics, 0–4), whether it looks made for Kitabo, strengths, and faults ranked P0–P3 with frame names.
- **B, measurements (sub-agent).** Runs `design/review/a11y.figma.js`, read-only, one page per call. It doesn't see A.

### What B measures (new; the D6 audit already covers text contrast and most targets)
1. Contrast of what isn't text, at least 3:1: field and button edges, checkboxes, icons that carry meaning, the focus ring on each ground, chart bars and lines. Decoration is listed, not failed.
2. Every tappable part, including those `TAPPABLE` leaves out: 44 px, and the gap between neighbours.
3. Every control has a visible focus version in the library.
4. Layer order against reading order, frame by frame.
5. Headings: one page title, no skipped levels; the answer against the title in size.
6. Icon-only buttons with no name; fields with no visible label; error states with no words.
7. Anything told by colour alone, checked in greyscale.
8. Smallest text size used, and where.
9. **Reflow:** Home, Transactions, Tax and Settings on temporary copies at 320 px, and Home with text at 200%. Copies are deleted afterwards.

### Already known, checked against A and B at synthesis
"Needs your help" ends 1 px above the phone bar's edge; titles are larger than answers on Loan pack, Team and the proof sheet (the proof sheet was approved in s106); "Connected. Send … a receipt photo" invites photos the bot can't read (B14); the checking page's "still free until" is wrong for a late payer (F14).

### Files that result
- `design/review/report.md`: verdict, scores, ranked faults (each with a frame link, why it matters, the fix and its size), and the coverage list.
- `design/review/a11y-spec.md`: what Figma can't show and the code must do: names for icon buttons, focus order, where focus goes when a sheet opens and closes, what is announced (saving, errors, "Connected"), page titles, headings and landmarks. Each F feature tests against its part.

- **Failure modes:** a sub-agent dies or returns nothing usable → rerun that one only; if it fails again, do its part inline and open the report with impeccable's "degraded" line. A fix breaks an approved screen → restore from the Figma version saved before step 2 or step 8.
- **Trade-offs:** reviewing Figma now rather than a coded prototype later. It misses real behaviour, but a layout fault costs far less to fix before code. The strongest alternative, coding one screen first, breaks Gate D2.

## Cost

USD 0 of Kitabo's AI budget, 0 WhatsApp sends, 0 Figma AI calls. Two sub-agents, plus one rerun at most, count against the user's Claude usage limit.

## Steps

**Part 1: finish the screens**
- [x] 1. Data and checks for staff and accountant Settings, their "Delete my account", and the accountant's menu line; Q69 in facts.md; the WCAG success criteria used, recorded in facts.md with w3.org links (check: `check-screens.mjs` exit 0; give the accountant a WhatsApp row → exit 1 → restore → 0)
- [x] 2. Save a Figma version. Correct the 4 wrong rows. Draw the 4 frames from existing parts (check: `audit.figma.js` on pages 10 and 13 → 0; new rule "staff badge": a staff frame shows "Needs your help" only on items staff sent → fails on today's frames, 0 after)
- [x] 3. Figures and pictures: `figures.json` and `figures-13.json` updated, screenshots saved, DESIGN.md (Shell) and context-map row F13 corrected (check: `check-figures.mjs` exit 0)

**Part 2: review**
- [x] 4. Write `a11y.figma.js` and export the pictures (check: on a temporary copy with a faint field edge, a 30 px button and an unnamed icon button → 3 of 3 caught → copy deleted)
- [x] 5. Run A and B as two separate sub-agents at the same time (check: both return in full; A's prompt holds no known faults)
- [x] 6. Check each fault against Figma myself, drop the false ones and say which; then write `report.md` and `a11y-spec.md`, with copy faults checked by `design:ux-copy` (check: every fault has a frame link and a measurement or picture; the coverage list adds up to 165)
- [x] 7. **Stop: show the report. The user picks what to fix.** (picked: 1–9, 13, 14, 15, 17, 19, 20, 25, 27, 29, 30)

**Part 3: fix and decide**
- [x] 8. Save a Figma version. Fix the chosen faults in the library part first, then the frames; list every approved screen that changed, with before and after pictures (check: all page audits 0, all five `check-*.mjs` scripts and `check-figma.mjs` exit 0, B's script rerun with the chosen faults gone)
- [x] 9. **Stop: Gate D2.** One list of every page with its link: approve, or say what to change (approved by the user, 2026-12-24)
- [x] 10. Close out: the gate's answer in memory.md, CLAUDE.md and design.md; the plan's Result; the history entry; the prompt for F01

## Files

- Create: `design/review/a11y.figma.js`, `design/review/report.md`, `design/review/a11y-spec.md`, pictures in `design/review/`
- Change: `design/d6/check-screens.mjs`, `strings.json`, `check-figures.mjs`, `figures.json`, `figures-13.json`, `audit.figma.js`; DESIGN.md; docs/facts.md; docs/context-map.md; memory.md; docs/history/sessions.md; at the gate, CLAUDE.md and design.md
- Figma: pages `10 Core`, `13 Manage`; others only for faults the user picks

## Acceptance criteria

- WHEN staff open Settings KITABO SHALL show only their own number, language, terms and account.
- WHEN an accountant opens Settings KITABO SHALL show no WhatsApp section.
- WHEN a staff frame shows an item only the owner can answer KITABO SHALL say "Waiting for the owner".
- WHEN a fault is reported KITABO SHALL name the frame, the people it affects, its rank and a concrete fix.
- WHEN a frame wasn't looked at KITABO SHALL say so in the report.
- WHEN something can't be proved in Figma KITABO SHALL list it as a test for a named F feature, never as passed.
- WHEN the user hasn't said yes to Gate D2 KITABO SHALL keep frontend code blocked.

## Verification

- `node design/d5/check-sample.mjs`, `design/d6/check-screens.mjs`, `design/d6/check-figures.mjs`, `design/d7/check-chats.mjs`, `design/d7/check-links.mjs` → exit 0 (run together; all five were 0 on 2026-12-23, before this plan), and `design/d7/check-figma.mjs` after page 17 is read back.
- `audit.figma.js` → 0 on every page changed; on all 8 pages at step 8.
- **Break it once:** steps 1, 2 and 4 each name their break.
- **No tool here can prove:** how the screens feel to a shop owner, how flow 6 moves, or how a screen reader sounds.

## Risks and open questions

- **Q69 (new):** what does an invited staff member or accountant agree to, and when? F12 decides, with the lawyer (L4).
- Both assessments come from the same kind of model as the one that drew the screens. Separate sub-agents reduce that bias but don't remove it. Showing Home and one WhatsApp flow to 3 to 5 shop owners is still the best test, and only the user can do it.
- A's scores are opinions. The ranked faults matter more than the number.
- A fault in a shared part changes many approved frames at once, so step 8 lists them all.

## Progress

- 2026-12-23 · session 117 · planned, then approved by the user, defaults included. The build starts in a new session (user). No step started; Figma was only read.
- 2026-12-24 · session 118 · steps 1–6 done, stopped at step 7. [Report](../design/review/report.md): 12 P1, 21 P2, 7 P3, no P0; 161 frames looked at and 4 measured only (165). [Tests for the code](../design/review/a11y-spec.md). Figma version before the step 2 changes: `2436165881028816814`. Also fixed: the accountant's floating bottom bar. **Next:** the user picks the faults for step 8.
- 2026-12-24 · session 118 · step 8 done: the 19 chosen faults are fixed, with 5 new frames (170 in all). [What changed, with pictures](../design/review/report.md#fixed-in-step-8-2026-12-24). Page audits 0 on all 8 pages; `check-figures` 959 figures, 0 wrong; the five offline scripts and `check-figma` exit 0 after page 17 was read back; two breaks caught and restored (a wrong total in the data; an accountant page made too short). Reviewer B's script again: every control has a focus version, and nothing is cut at 320 px or on the large-text frame. It still lists "Technical details", because it looks for a known part name; the row is 44 px with a focus ring. Undo point: Figma version `2436406120018832640`. **Next:** step 9, Gate D2.
- 2026-12-24 · session 118 · steps 9–10: the user approved the screens; closed out.

## Result
Done 2026-12-24 (s118). **Gate D2 passed:** "approve the screens and close out the D-review". The approved state is the Figma version "Gate D2: screens approved 2026-12-24".

- **Reviewed:** 165 frames, 161 looked at and 4 measured only. No P0, 12 P1, 21 P2, 7 P3 ([report](../design/review/report.md)).
- **Fixed:** the 19 faults the user chose, with 5 new frames; 170 frames in all.
- **Drawn:** Settings for staff and accountants (4 frames).
- **Left as they are:** the other faults, listed [by feature](../design/review/report.md#still-open-by-feature). Faults 10, 11 and 12 still need the user's decision; approving the screens didn't answer them.
- **For the code:** [the accessibility spec](../design/review/a11y-spec.md), one test list per F feature. None has passed yet. Its error sentences are new wording, mostly not drawn.

**Not verified:** no shop owner, loan officer or screen reader user has tried the screens. The scores (25/40, 24/40, 24/36) are from before the fixes.

## What we learned
- Check the finished work against the user's picked list, not against memory of it. Fault 18 was changed without being chosen, and was found and put back only at the end.
- Look at the finished picture as well as the audit. Home's doubled card edge passed every check.
- A fixed sample year pays off: when the voice-note share grew to the whole period, the checks showed every screen it touched.

## Next session
"Plan F01 (tokens, fonts and icons). Gate D2 passed on 2026-12-24. Check first that the Stage D branch d1-research-moodboard is on main, then work on branch f01-tokens-fonts-icons. Read .claude/rules/design.md, DESIGN.md and the F01 row of docs/context-map.md. Stop for approval before building."
