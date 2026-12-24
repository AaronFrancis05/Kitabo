# ADR-0014: Agent context layout: a small always-loaded core, path-scoped rules, and everything else read on demand

- **Status:** accepted (Gate A, 2026-12-14); session length, status board budget, questions and the ask-before list amended by [ADR-0030](0030-whole-feature-sessions-fewer-stops.md) (2026-12-23)
- **Date:** 2026-12-14
- **Feature(s):** A7. It changes how every later feature session starts, saves and ends.
- **Deciders:** user (at Gate A) + Claude session 5

## Context
Kitabo is built by Claude Code sessions, one feature ID each. Four sessions in, the way the project remembers had problems that grow with every feature:
- **memory.md grew without bound.** It held the registry, the decisions table, the session log, 37 verified facts and 24 open questions: 258 lines, about 25 more per session. Every session read all of it, though most sessions need a few facts.
- **"Read the docs that cover the feature" had no map.** The Stage A docs total about 2,800 lines. Without a pointer to sections, a session either reads too much or guesses.
- **Copies drifted.** The same decision written in BUILD_PLAN, the threat model, ai-pipeline.md and the ADRs already disagrees in 5 places (docs/adr/README.md). An agent that sees two versions may pick either (V38).
- **Progress was lost.** Session 2 ended before memory.md was updated, and session 3 rebuilt its entry from files on disk.
- **The plan template was another project's.** `prompts/TEMPLATE.md` still referred to Prisma Studio, Cloudinary, Clerk and "generations". A root `prompts/` folder would also collide with the AI prompt files in `packages/ai/prompts/` (ADR-0012).

Facts about Claude Code (docs/facts.md):
- **V38:** CLAUDE.md files should stay under ~200 lines, and imports don't cut the context cost.
- **V39:** rules with `paths:` load only for matching files.
- **V40:** the root CLAUDE.md is re-read after `/compact`.
- **V41:** with a CLAUDE.md present, AGENTS.md is ignored.
- **V42:** `/doctor prompt-audit` finds contradictions between instruction files.

The layout borrows from a public project built the same way: [jsmastery-pro/admuse](https://github.com/jsmastery-pro/admuse), read on 2026-12-14. Its AGENTS.md does several things this ADR adopts:
- one living file of decisions that are still true, one line each with its reason, under a line cap;
- numbered design invariants that every plan must name;
- "who owns what", so each responsibility has one module;
- self-contained plans in `prompts/NN-*.md` with Result and "What we learned" sections, indexed one line each;
- check scripts that turn a rule into something the build proves (`check:auth` runs before every build);
- a fixed reporting format;
- an approval step that offers "Approve, I'll build in a fresh session".

We take the structure, not the product or its rules.

## Decision
Organise what sessions know into four tiers by when it must be in context:

1. **Always loaded** (≈ 250 lines in total):
   - `CLAUDE.md` (≤ 150 lines): rules, gates, a context budget, who owns what, 15 numbered invariants each with the check that proves it, product rules, cross-cutting gotchas, the build workflow and the reporting format;
   - `memory.md` (≤ 100 lines), imported with `@memory.md`: a status board holding "Now", "Last session" and the feature registry.
2. **Loaded by path:** `.claude/rules/{database,api,ai,domain,design}.md`, each ≤ 60 lines, scoped to `supabase/**`, `apps/api/**`, `packages/ai/**`, `packages/domain/**` and `apps/web/**`. They hold area rules and area gotchas, with pointers to SEC controls and facts.
3. **Read on demand, by grep:**
   - `docs/context-map.md`: one row per feature ID naming the ADRs, doc sections, controls and invariants it needs;
   - `docs/facts.md`: verified facts V01–V43 with a "Used by" column, plus open questions Q1–Q26;
   - the ADRs and the doc sections the row names;
   - the current plan `plans/<ID>-<slug>.md`.
4. **Never read by default:** `docs/history/sessions.md` (the full session log, append-only) and done plans.

Also:
- Plans move from `prompts/` to `plans/`. The template is rewritten for Kitabo, adding a Context section that sets the reading budget, a Progress log and a "Next session" prompt. The registry's Plan column is the plan index.
- **Save as you go:** tick a plan step when its check passes, and update "Last session" when a deliverable exists.
- **Each invariant names its proof**, a SEC control's test or a domain.md §16 constraint, so correctness doesn't depend on a session remembering the rule.
- **Rules new to Kitabo**, carried over from the reference project:
  - ask before adding a dependency, changing a schema that holds data, deleting data, resetting a database, deploying, sending a real WhatsApp message or overspending AI budget;
  - applied migrations are never edited;
  - one check per plan proves an invariant by breaking it;
  - questions go to the question panel with 2–4 options, the recommended one first.

## Options considered
| Option | For | Against |
|---|---|---|
| A. Tiers + path rules + context map (chosen) | The always-loaded part stays the same size as features ship; area rules arrive only when relevant; facts and history never load unasked | More files to keep in step; path rules don't load during Figma or docs-only work, so plans must list them |
| B. Keep one growing memory.md + CLAUDE.md | Simple, one place to look | Grows about 25 lines per session and is read whole every time; history crowds out status |
| C. One AGENTS.md, as in the reference project | Works with other coding tools too; one file | Claude Code ignores AGENTS.md while a CLAUDE.md exists (V41); one file can't scope rules by path; Kitabo has 7 packages and 4 roles, so a single ~170-line file would either overflow or drop area detail |
| D. A SessionStart hook that prints memory.md | Never forgotten | One more moving part in settings; an `@memory.md` import does the same job with a documented feature (V43), and CLAUDE.md is re-read after `/compact` (V40) |

## Consequences
- **Good:**
  - A session starts with ≈ 250 lines of status and rules, not 330 (the old CLAUDE.md + memory.md), and that number stays flat as the registry fills in.
  - Each kind of knowledge has one home, so a fact can't drift into two versions.
  - A cut-off session leaves its progress in plan checkboxes and "Last session".
  - The handoff prompt lets the next session start cold.
- **Bad / accepted risks:**
  - The imported memory.md costs context in every session, including quick questions (V38). That is why it has a 100-line budget.
  - The context map is a hand-kept index that can go stale. Close-out corrects the row when a plan needed something else.
  - Path rules depend on a Claude Code feature (V39). If it changes, the rules still exist as files that plans can name.
  - The 5 Stage A conflicts stay in the docs until Gate A. CLAUDE.md says to take the ADR's side.
- **Revisit if:**
  - memory.md exceeds 100 lines, or CLAUDE.md 150, for two sessions in a row;
  - a session breaks an area rule because the rule didn't load;
  - Claude Code changes how rules or imports load.

## Verification
- `wc -l CLAUDE.md memory.md .claude/rules/*.md`: within the budgets (session 5 log).
- A link check over every Markdown file finds no broken relative links (session 5 log).
- Every rule in the old CLAUDE.md appears in the new CLAUDE.md or in an area rule (session 5 log, with the mapping).
- **B01's session** starts from memory.md and its context-map row only, lists in its report what it read, and needs no other doc. If it does, fix the row.
