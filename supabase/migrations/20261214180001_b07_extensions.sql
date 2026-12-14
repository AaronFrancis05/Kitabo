-- B07 · job system extensions (ADR-0003). Plan: plans/B07-job-system.md. Facts: V65.
-- pgmq creates and owns its own `pgmq` schema; pg_cron always lives in pg_catalog + `cron`;
-- pg_net goes in `extensions` and creates the `net` schema. None of these schemas is on the Data API.
create extension if not exists pgmq;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
