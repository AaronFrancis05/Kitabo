# ADR-0003: Background jobs on pgmq queues, drained by `waitUntil` plus pg_cron

- **Status:** accepted (Gate A, 2026-12-14); item 4 amended by [ADR-0020](0020-fast-guarded-drain-tick.md)
- **Date:** 2026-12-12
- **Feature(s):** B07 (built); B18, B20, B24, B27 and B29 use it
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- The webhook must store the message, queue a job and return 200 in under a second (SEC-06). The slow work (media copy, extraction, the reply) must never be lost.
- Facts ([facts.md](../facts.md) → Verified facts):
  - Vercel Cron on Hobby runs at most once a day, so it can't drive a per-minute queue.
  - Supabase Queues is built on the `pgmq` extension. It needs Postgres 15.6.1.143 or later, and queues aren't exposed over the Data API unless you turn that on. `send` accepts a delay (`sleep_seconds`). Supabase describes delivery as "exactly once … within a customizable visibility window".
  - Supabase Cron is pg_cron. The docs recommend at most 8 concurrent jobs, each running for at most 10 minutes.
  - Still open: whether `pgmq` and `pg_net` are available on the **Free** plan (**Q7**), and the drain's time budget on Vercel (**Q17**).

## Decision
Every background job is a pgmq message. A drain runs it with an idempotent handler.

1. **Queues:**
   - `ingest`, `extract`, `notify` and `payments` (flows.md §2, §5);
   - `scheduled`, for work started by pg_cron: the Monday summary (B24) and the retention purge (SEC-31).
2. **Enqueue in the same database transaction as the cause.** For example, `inbound_messages` insert plus `pgmq.send` happen in one Postgres function. A rollback therefore never leaves an orphan job, and a commit never loses one.
3. **Access only through our own Postgres functions:**
   - `EXECUTE` is granted to `service_role` only and revoked from `public`, `anon` and `authenticated`;
   - the `pgmq` schema stays off the Data API.
   - pgTAP proves that `anon` and `authenticated` can't enqueue or read. The `Queue` adapter wraps these functions.
4. **Two triggers for one drain:**
   - **fast path:** `Runtime.waitUntil(drain())` right after the webhook responds;
   - **safety net:** pg_cron runs every minute and calls `pg_net` to POST to `/internal/jobs/drain`, signed with HMAC + timestamp + nonce (SEC-36);
   - **on the VPS:** `worker.ts` polls continuously with the same handlers, and the cron trigger can stay on as a backstop.
5. **The drain loop** reads a batch with a visibility timeout and runs the handlers. It stops when `Runtime.deadline()` is less than 5 s away.
6. **At-least-once by design.** Every handler is idempotent by a natural key (`inbound_message_id`, `source_id`, `payment_id`). We don't rely on the "exactly once" wording: a handler that runs longer than its visibility timeout can run twice.
7. **Retries:**
   - backoff of 30 s · 4^(read_ct−1);
   - after 3 failed reads: `archive`, a `job_failures` row and an admin WhatsApp alert (flows.md §7).
8. **Deliberate deferrals are not failures.** When a job must wait (spend cap, [ADR-0013](0013-ai-spend-caps-defer-not-drop.md)), the handler re-sends it with a delay and deletes the original. The new message starts at `read_ct` 0, so a deferral can never push a job into the dead-letter queue.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. pgmq + `waitUntil` + pg_cron (chosen)** | Lives in the database we already run; enqueue is transactional; works unchanged on the VPS; no new vendor | The database also carries the queue load; Free-plan availability is unverified (Q7) |
| B. Vercel Cron | Built in | Hobby runs once a day (verified); ties scheduling to Vercel, so it's lost in the VPS move |
| C. Vercel's own queue, workflow or worker products | Managed | The docs show they exist, but plan availability and prices weren't checked; ties jobs to Vercel |
| D. Redis queue (for example BullMQ on a hosted Redis) | Mature | Another service and bill; needs a long-running worker, which Vercel functions are not |
| E. A hosted job service | Retries and dashboards included | Document payloads would pass through one more processor (SEC-35); another vendor |
| F. A plain `jobs` table with `SKIP LOCKED` | No extension | We'd rebuild the visibility timeout, delay and archive that pgmq already provides |

## Consequences
- **Good:**
  - One queue model across Vercel and the VPS.
  - No job is lost between "message stored" and "work queued".
- **Bad / accepted risks:**
  - Queue traffic adds load on a small Supabase instance (L2 measures it).
  - Up to 1 minute of delay if the fast path dies.
  - The function time limit caps each drain (Q17).
- **Revisit if:**
  - Q7 shows pgmq or pg_net missing on the plan in use;
  - L2 shows queue polling is a noticeable share of database CPU;
  - job latency p95 goes above 2 minutes.

## Verification
B07 tests:
- retry and backoff timing;
- dead-letter after 3 failures, with an alert row;
- the drain endpoint rejects a bad signature, a stale timestamp and a reused nonce;
- the same message handled twice gives one effect;
- a rolled-back transaction leaves no job;
- a deferral re-sends with `read_ct` 0;
- the loop stops at the deadline;
- `anon` and `authenticated` can't call the queue functions (pgTAP).
