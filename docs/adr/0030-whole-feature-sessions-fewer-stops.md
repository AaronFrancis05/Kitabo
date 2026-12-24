# ADR-0030: One session builds a whole feature, with fewer stops, and evidence lives in the plan

- **Status:** accepted 2026-12-23 (amends [ADR-0014](0014-agent-context-layout.md): session length, status board budget, questions, ask-before list)
- **Date:** 2026-12-23
- **Feature(s):** every session
- **Deciders:** user ("yes to all") + Claude session 113

## Context
ADR-0014 was written after four sessions, when two had been cut off, so it treats context as scarce. The logs of 138 Kitabo sessions (counted locally on 2026-12-23) show a different problem:
- Automatic compaction happened 3 times, at about 370,000 tokens. The median session peaked at about 202,000.
- B23 took about 20 sessions and B20 took 14, often one plan step each. Every session starts at about 85,000 tokens and makes a median of 18 tool calls before its first code edit.
- 245 questions were asked, and the recommended option was chosen in 83% of the recorded answers.
- About 39% of file edits went to plans, status and docs, against 54% to product code. memory.md stayed under 100 lines but reached 26 KB, because its rows grew instead.
- With two branches open, ADR-0023, five facts and 16 session numbers were used twice.

Anthropic's guidance for Opus 5.6 points the same way: the model follows rules literally and takes the more cautious one when two conflict, and step-by-step process rules can lower quality.

## Decision
Keep ADR-0014's tiers and change how sessions work inside them:
1. **One feature per session, all of it.** A session builds every approved step. It stops early only for a gate, a live step that needs the user, or a real blocker.
2. **Ask when the answer changes something that matters:** scope, cost, stored data, a dependency or an invariant. Otherwise decide, note it in the plan and go on. A contained fix needs no plan file.
3. **Commit locally after each verified step.** Push, PR and merge still need the user's yes.
4. **Ask before what git can't undo:** the hosted database, real data, untracked files, deploys, real WhatsApp messages, new dependencies and extra AI spend. Local resets and refactoring go ahead.
5. **Write each thing once.** Progress and evidence go in the plan; memory.md holds one line per feature and stays under 8 KB.
6. **Parallel branches reserve number blocks** in memory.md → Numbers.

The invariants, Gate D2, the rules on secrets and personal data, sources for facts, and evidence for "done" don't change.

## Options considered
| Option | For | Against |
|---|---|---|
| A. Loosen the workflow, keep every safety rule (chosen) | Removes the restarts and stops the logs show | Longer sessions, so a cut-off can lose more; step commits and ticked steps limit that |
| B. Keep ADR-0014 as it was | Known to work | About 20 sessions for one feature |
| C. Drop plans and approval stops too | Fastest | The plan is where the user corrects scope before code exists |

## Consequences
- **Good:** fewer restarts, fewer questions, and a commit to go back to after each step.
- **Accepted risks:** Claude makes more small choices alone, so the user reads them in the plan's Decisions. The effect on quality is expected, not measured.
- **Revisit if:** the next two features don't take clearly fewer sessions than B23, a session loses work, or a choice made alone has to be undone.

## Verification
- `wc -l CLAUDE.md .claude/rules/*.md; wc -c memory.md` within the budgets in CLAUDE.md.
- After two more features, compare sessions per feature, questions asked and rework with B23.
