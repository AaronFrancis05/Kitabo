# ADR-0013: AI spend caps per business and in total, per day; over the cap, jobs wait and are never dropped

- **Status:** accepted (Gate A, 2026-12-14). This is proposal **P8** in [ai-pipeline.md](../architecture/ai-pipeline.md) §12. SEC-05 was reworded to match.
- **Date:** 2026-12-12
- **Feature(s):** B08 (cap check in the wrapper), B07 (deferral), B20 (owner reply), B28 (admin view)
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- Threat: a flood of media, or a bug, runs up the Claude bill ("denial of wallet"; SEC-05 in [threat-model.md](../security/threat-model.md)).
- **The two Stage A docs disagree:**
  - SEC-05 says: at 100% of a cap, "hard stop → review queue";
  - ai-pipeline.md §9.3 says: at 100%, jobs **wait** until 00:00 Kampala time and are never dropped.
- A5's estimate is USD 0.23 per shop-month typical and 0.36 worst (ai-pipeline.md §9.2). A daily cap of USD 0.50 is more than a typical month.
- Facts: prices are in [facts.md](../facts.md) → Verified facts. One Sonnet statement-page re-run (4,900 in / 5,000 out) costs about USD 0.06, the largest single call in the A5 table (computed locally).
- Not verified: what spend limits the Anthropic Console offers on an account or key (added to **Q22**).

## Decision
1. **Caps** (policy values, in config):
   - **per business:** USD 0.50 per Kampala business day, with an admin alert at 80%;
   - **global:** pilot value USD 20 per day, with an alert at 80% and a WhatsApp alert to the admin at 100%.
2. **Checked before every call** in `ai.run()`: sum `ai_usage.cost_micro_usd` for the business and for everyone over the current Kampala business day (00:00 Kampala = 21:00 UTC). If either cap is reached, the wrapper raises `CapReached` and makes no call.
3. **Over the cap, the job waits:**
   - the handler re-sends the job with a delay until the next 00:00 Kampala, plus a random 0–30 minutes so jobs don't all start at once;
   - it then deletes the original message;
   - the new message starts at `read_ct` 0, so waiting never counts towards the dead-letter limit ([ADR-0003](0003-jobs-pgmq-pg-cron.md) §8). This replaces ai-pipeline.md §9.3's "using pgmq's visibility timeout".
4. **Nothing is dropped and nothing goes to the review queue because of a cap.** The owner isn't asked to type what the AI will read a few hours later.
5. **The owner hears once per day:** "Got it. I'll finish reading these tomorrow morning." ai-pipeline.md §9.3 and §11 said "later today" until Gate A, which was wrong when jobs wait until midnight. The final wording is a B20/D7 copy decision.
6. **Backstop outside our code:** a spend limit on the Anthropic account, if the Console offers one (Q22).
7. **Small overshoot is accepted:** calls already in flight when a cap is reached still finish. The overshoot is at most one call per concurrent worker, about USD 0.06 each in the worst case.
8. **Applied at Gate A:** SEC-05 changed from "hard stop at 100% → review queue" to "at 100%, AI jobs wait until the next Kampala day; nothing is dropped". ai-pipeline.md §9.3 and §11 were updated to match.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Daily caps, jobs wait until the next Kampala day (chosen)** | Cost per business per day is bounded; no work lost; no extra owner effort | A busy shop may wait until the next morning; a global cap delays every shop |
| B. Hard stop → review queue (SEC-05 as written) | Owner gets an answer path at once | The owner types figures the AI would have read hours later, to save cents |
| C. Only a Console spend limit | No code | Stops every shop at once when hit; one abusive tenant can use up everyone's budget |
| D. Per-business monthly cap | Matches the monthly budget target | One big upload on day 1 (a year of old receipts) blocks the rest of the month |

## Consequences
- **Good:**
  - Denial of wallet is bounded at about USD 0.50 per business per day and USD 20 in total.
  - Every document is eventually read.
- **Bad / accepted risks:**
  - A large backlog takes several days to clear. The owner is told.
  - A small overshoot past each cap (Decision 7).
- **Revisit if:**
  - more than 5% of pilot businesses hit their daily cap in a month;
  - the global cap is reached more than once in a month;
  - measured costs (B17) differ from the A5 estimate by more than 2×.

## Verification
B08 and B07 tests:
- seeded `ai_usage` at the cap → the call isn't made and `CapReached` is raised;
- the 80% alert fires once per business per day;
- a deferral re-sends with a delay ending between 00:00 and 00:30 Kampala, deletes the original and starts at `read_ct` 0;
- the owner gets one reply per day, however many jobs wait;
- with N concurrent workers, overshoot is at most N calls.
