# ADR-0020: A guarded 5-second drain tick, extract on the webhook kick, a 20 s summary debounce

- **Status:** accepted 2026-12-18 (amends [ADR-0003](0003-jobs-pgmq-pg-cron.md) §Decision item 4 and B20 D5)
- **Date:** 2026-12-18
- **Feature(s):** Q44 (builds on B07, B18, B20)
- **Deciders:** user + Claude session 72 (decision, [plan](../../plans/Q44-reply-latency.md) approved), session 73 (recorded)

## Context
- Upload → first reply took **~2.5–3 min** live (s68, Q44 in [facts.md](../facts.md)). Extraction takes seconds. The time goes to three waits:
  1. the webhook kick drains `ingest` and `notify` only, so `books.extract` waits for the 1-minute pg_cron tick (~43 s in s68);
  2. `wa.summary` is queued with a 60 s quiet debounce (B20 D5);
  3. the summary then waits for the next 1-minute tick (~58 s).
- The user set the target at **under 45 s** from the inbound message to the summary send (s72).
- Facts: Supabase Cron accepts `'[1-59] seconds'` schedules on Postgres ≥ 15.1.1.61 (V99), and Frankfurt runs pg_cron 1.6.4 (s72). The docs recommend at most 8 concurrent cron jobs (V18). The drain stops 5 s before the platform deadline (V32). A Vercel cold start costs ~4–5 s (V97). Supabase never purges `cron.job_run_details` on its own (V99).
- An idle system must stay cheap. On Vercel every drain POST is a function invocation, and on Supabase Free every request counts as activity.

## Decision
Poll the database cheaply and often, and wake Vercel only when a job is due.

1. **Guarded fast tick** (replaces ADR-0003 item 4's "pg_cron runs every minute"): the pg_cron job `kitabo-drain` runs every `5 seconds` and calls `private.drain_kick_if_ready()`. That function calls the existing signed `private.drain_kick()` (HMAC + timestamp + nonce, SEC-36) only when `private.jobs_ready()` finds a message with `vt <= now()` in some queue. An idle system makes no pg_net request, so Vercel isn't invoked. A deferred or backing-off message has a future `vt`, so it doesn't wake the drain.
2. **The webhook kick also drains `extract`** (ADR-0003 item 4's fast path): `["ingest", "notify", "extract"]`. The drain loop re-reads until the queues are empty, so one invocation runs ingest and then the extraction it queued. The deadline stop (item 5) and the spend cap inside the handler ([ADR-0013](0013-ai-spend-caps-defer-not-drop.md)) are unchanged.
3. **Summary debounce 60 s → 20 s** (amends B20 D5): `SUMMARY_QUIET_S` = 20. A burst of uploads within 20 s still gets one reply.
4. **Cron history purge:** a daily job `kitabo-cron-purge` deletes `cron.job_run_details` rows older than 2 days. A 5 s tick writes ~17,280 rows a day.

ADR-0003's other items stand: the VPS worker still polls continuously (L6), and the cron trigger can stay on there as a backstop.

## Options considered
| Option | For | Against |
|---|---|---|
| A (chosen): guarded 5 s tick + extract on the kick + 20 s debounce | ~30–45 s expected; idle = 0 requests; no new service | 12 cron runs a minute in Postgres; more drains can overlap |
| B: unguarded 10 s tick | simplest SQL | ~8,640 Vercel invocations a day while idle; keeps Supabase awake |
| C: in-process kick only (a handler kicks a drain when it queues a follow-on job) | no faster cron | the 20 s summary delay still needs a timer; ~70–80 s total, misses the target |
| D: keep the 1-minute tick, drop the debounce | one-line change | still ~1–2 min; a burst sends several replies |

## Consequences
- Good: the reply lands in under a minute; an idle system costs nothing beyond a cheap `exists` query every 5 s; a lost kick is retried 5 s later.
- Bad / accepted risks: drains overlap more often. pgmq's visibility timeout hides a read message from the other drain, and every handler is idempotent by natural key (ADR-0003 item 6, invariant 8). A burst raises concurrent Vercel invocations, bounded by the visible messages. Whether cron runs count as "activity" for the Free 7-day pause (V17) is not claimed either way.
- What would make us revisit this: the live total lands above 45 s (the next lever is the debounce, not the tick); cron load shows up in Postgres metrics; the VPS move (L6), where the worker polls anyway.

## Verification
- pgTAP `103_q44_fast_drain`: empty queues → `jobs_ready` false and `drain_kick_if_ready` null; a visible message → true; only a future-`vt` message → false; `kitabo-drain` runs every `5 seconds` and calls `drain_kick_if_ready`; the purge job exists; `anon`, `authenticated` and `service_role` can't execute either function.
- Breaks: the guard removed → "empty → null" fails; `extract` dropped from the kick → the wiring test fails.
- Live: idle 10 min → 0 drain requests; one phone upload → summary sent < 45 s after the inbound message, hop table in the Q44 plan.
