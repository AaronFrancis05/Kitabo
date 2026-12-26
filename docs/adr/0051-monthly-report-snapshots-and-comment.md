# ADR-0051: Monthly reports are snapshots checked when asked for; the AI comment comes ahead, by batch, without numbers

- **Status:** accepted 2026-12-24 (approved by the user with the B25 plan, decision D14)
- **Date:** 2026-12-24
- **Feature(s):** B25 (monthly PDF); B26 reuses the snapshot rule; F09 serves the same file
- **Deciders:** user + Claude (B25 planning session; written in session 203)
- **Amends:** [ADR-0009](0009-model-routing-haiku-first.md) for one prompt, `report_comment`. Its other rules stay.

## Context
- An owner can ask for a month at any time, and can still correct a payment in that month afterwards. Until now domain.md §10 said that a change marks the report `stale`. That needs a trigger on every table a report reads, and a table that is forgotten would leave an old PDF looking current.
- A comment by Claude Sonnet costs half as much through the Message Batches API ([V08](../facts.md)), but a batch can take up to 24 hours ([V229](../facts.md)). An owner who has just asked for a report can't wait for that.
- ADR-0009 starts every prompt on Haiku and moves to Sonnet only when the output is invalid. It also gives every Sonnet call the server-side refusal fallback, which a batch request can't set (V229).
- A wrong figure in a sentence does as much harm as a wrong figure in a table. Invariant 5 asks for proof behind every number, and a model can't give one.

## Decision
**1. A report is a snapshot, checked each time someone asks for it.**
- Kitabo works out the figures again and hashes them with the shop name, the comment and the layout version (`inputs_hash`).
- The same hash serves the stored PDF. A different hash makes a new row and a new PDF; the old row stays as it was.
- No `stale` flag and no trigger exist. The PDF, the API answer and the WhatsApp caption all print from the same stored figures.

**2. The comment is prepared ahead.**
- When it is switched on, a job on the 1st of the month submits one batch per shop, for the month just finished.
- A report never waits for a comment. If there is none, or the figures have changed since it was written, the PDF has no comment and nothing takes its place.

**3. The model writes no numbers.**
- It writes 1 to 3 sentences with placeholders from a fixed list, such as `{profit}` or `{sales_change}`. Code fills in the figures, and also decides whether something rose or fell.
- Code throws the comment away if it holds a digit, an unknown placeholder or a word from a short list (tax, loan, guarantee).
- The model sees totals and Kitabo's own category codes only: no shop name, phone number, customer, note or category name that a person typed (ADR-0012).

**4. One Sonnet attempt, by batch.** `report_comment` goes straight to `claude-sonnet-5-5`, with no Haiku attempt, no second attempt and no refusal fallback. A refused, cut-off, invalid or expired answer all end the same way: a report without a comment.

**5. It ships switched off.** `REPORT_COMMENT_ENABLED` defaults to `false`, and B25's migration creates no cron job for it. Switching it on takes a paid Anthropic key, a passed eval run and the user's yes.

## Options considered
| Option | For | Against |
|---|---|---|
| Check the hash when asked (chosen) | Can't miss an edit; no triggers; the same request gives the same file | The figures are worked out on every request |
| Mark reports `stale` with triggers | Cheap to read | Each new table or status needs a trigger, and a missed one shows old figures as current |
| Make every PDF on the 1st | Instant to serve | Files nobody opens, out of date after each correction |
| Ask for the comment live when the report is requested | Always matches the figures | Full price, and the owner waits for a model |
| Haiku first, as ADR-0009 says | Cheaper | An invalid-output retry can't judge prose, so Haiku's text would nearly always be the one shown |
| Let the model write the figures, then compare them | More natural sentences | A checker must understand prose; "almost double" would pass |

## Consequences
- **Good:** a report can't disagree with itself, or with the books at the moment it was asked for. A model fault costs a sentence, never a figure.
- **Bad / accepted risks:**
  - Late corrections remove the comment for that month.
  - Old PDFs stay in storage until the shop's data is deleted (B29).
  - Code guarantees the comment's numbers, not its judgement. That is what the evals are for.
  - A crash between creating a batch and saving its id can pay for one more batch, about USD 0.01.
- **What would make us revisit this:** working out the figures becomes slow for a large shop, or owners say that the comment is missing too often.

## Verification
- Same data gives the same row and file; one corrected payment gives a new row (B25 step 7).
- With the switch off, no comment job exists and no model call is made; a digit or an unknown placeholder rejects the comment (B25 step 11, break (e)).
- `pnpm evals` for `report_comment` passes before the switch is turned on.
