# <ID> · <Feature name>

Status: review

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** the user's words, verbatim.
**Builds on:** <feature IDs and earlier plans> · **Gate:** <A, D1, D2 or none> · **Branch:** `<id>-<slug>`

## Goal

One paragraph: what a shop owner, staff member, accountant or lender can do with Kitabo when this is done.

## Out of scope

What this plan deliberately doesn't do, and which feature does it instead.

## Decisions

Each answered question and each default picked, with its reason. Choices made while building go here too, with the step number. A decision that outlives this feature also becomes an ADR (approved first).

- Decision: … because …

## Context

**The reading list.** Everything a fresh session needs on top of CLAUDE.md and memory.md. Start from this feature's row in docs/context-map.md.

- Invariants touched (CLAUDE.md #): …
- ADRs: …
- Doc sections: dom §…, flo §…, aip §…, thr TB… / SEC-…
- Facts and open questions: V…, Q… (from `grep -n "<ID>" docs/facts.md`)
- Area rules to read by hand (Figma or docs-only work): `.claude/rules/…`
- Skills and docs: … (with the installed version each was checked against)
- Code read: files and the functions in them

## Design

- **Principle:** the system design idea this plan applies, in one sentence.
- **Data:** tables, columns, constraints and indexes; the migration name; RLS policies; the pgTAP cases (owner, staff, accountant, sacco_viewer × read, insert, update, delete × own and other tenant).
- **Contracts:** the request and response Zod schemas added to `packages/contracts`.
- **Flow:** step by step. Mark each [transaction], [network call] (Claude, WhatsApp, Sunbird, MoMo, Storage) and [queue].
- **Invariants:** for each # touched, why it still holds.
- **Failure modes:** for each step, what happens if it fails or the process dies right after it, and what cleans up (retry, dead-letter queue, review queue).
- **Trade-offs:** the option chosen, the strongest rejected option, and why.

## Cost

AI calls per user action (model, tokens in/out, USD, from docs/facts.md prices), WhatsApp sends (template category), and the real spend this plan's checks use. State the session's cap. Going over it needs the user's yes.

## Steps

A step is a unit of checking, not a session: one session builds every approved step. Each step has its own check. Tick and commit a step the moment its check passes, before starting the next one.

- [ ] 1. … (check: …)
- [ ] 2. … (check: …)

## Files

- Create: …
- Change: …

## Acceptance criteria

- WHEN … KITABO SHALL …

## Verification

- The commands to run (`pnpm lint && pnpm typecheck && pnpm test`, `pnpm db:test`, `pnpm test:api-db`, `pnpm evals`), each with its expected result.
- Screens: 390, 768 and 1440 px (landing) or 390 and 1280 px (dashboard), compared with the approved Figma frames.
- **Proves each touched invariant by breaking it:** once per invariant, at this step, a check that fails when the guard is removed (for example, drop the RLS policy and pgTAP fails, or swap the constant-time compare and the signature test fails). Then restore the guard.

## Risks and open questions

Anything untested or unverified. New ones also go in docs/facts.md as Q-rows.

## Progress

One line per session: date · session N · steps done · where it stopped and why. A fresh session resumes from the first unticked step.

## Result

Filled at close-out: what shipped, how it differed from the plan and why, the evidence lines (command → result), and the one prompt that would have produced this in one pass.

## What we learned

The system design takeaway, in two or three sentences.

## Next session

The exact prompt to start the next session.
