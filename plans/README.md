# Plans

One plan per feature ID, named `<ID>-<slug>.md` (for example `B07-job-system.md`), copied from [TEMPLATE.md](TEMPLATE.md).

- **The index is the feature registry in [memory.md](../memory.md)**, in its Plan column. Plans aren't listed here a second time, because the copies would drift.
- A plan is self-contained: a fresh session can build from CLAUDE.md, memory.md and the plan alone.
- Status flows review → approved → in-progress → done (or dropped). Only the user approves.
- The plan's checkboxes and Progress lines are the crash-safe record of where a build stopped. The full evidence goes in its Result; memory.md holds one short line (ADR-0030).
- A `done` plan is history and isn't read by default. Its lasting choices are in CLAUDE.md, `.claude/rules/` and the ADRs.
- AI prompts are not plans. They live in `packages/ai/prompts/<purpose>/v<N>.md` (ADR-0012).
