# ADR-0007: Data lives in Supabase's Frankfurt region (eu-central-1), with the API functions next to it

- **Status:** accepted (Gate A, 2026-12-14)
- **Date:** 2026-12-12
- **Feature(s):** B01 (Vercel function region), B02 (Supabase project creation); L4 and L6 depend on it
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- [BUILD_PLAN](../BUILD_PLAN.md) §2 said "an EU region (London or Frankfurt)". **London is not in the EU**, so that line was corrected at Gate A.
- Facts ([facts.md](../facts.md) → Verified facts):
  - Supabase offers 17 specific regions. The EU ones are Ireland (`eu-west-1`), Paris (`eu-west-3`), Frankfurt (`eu-central-1`) and Stockholm (`eu-north-1`). London is `eu-west-2` and Zurich is `eu-central-2`.
  - Supabase's general "Europe" region "includes London and Zurich, which are not EU member states". Supabase's GDPR page advises a **specific** EU region when data must stay in the EU, because that pins the project to that exact AWS region.
  - The same page says a region is a data-location control and does not make an app GDPR compliant by itself. Backups, logs, exported data, Edge Functions and sub-processors also affect where data goes. Supabase offers a Data Processing Agreement (DPA).
  - Supabase lists **no African region**.
  - Vercel sets the function region in project settings or with `regions` in `vercel.json` / `vercel.ts`; the default is `iad1` (US East). Hobby can pick any single region; Pro and Enterprise can use several.
- Still open:
  - **Q9:** whether Uganda's Data Protection and Privacy Act allows this storage, and on what conditions;
  - **Q24 (new):** latency from Kampala to the candidate regions, and Vercel's region code for Frankfurt.

## Decision
1. **Create the Supabase project in the specific region Central EU (Frankfurt), `eu-central-1`**, not in the general "Europe" region, which may place it in London or Zurich.
2. **Pin the `api` Vercel project's functions to Vercel's Frankfurt region** with `regions` in the project config. The code is expected to be `fra1`, but that is not yet verified (Q24); B01 confirms it from Vercel's region list. This keeps every API-to-database call within one region.
3. **Measure before creating the project (Q24).** Time HTTPS round trips from Kampala to the EU candidates. If another EU region is clearly faster (median at least 20% lower), amend this ADR to that region **before** B02 creates the project. Once pilot data exists, we treat the region as fixed: moving would be a migration we haven't planned.
4. **What this region covers:** Postgres, Auth, Storage and the queues ([ADR-0003](0003-jobs-pgmq-pg-cron.md)).
   **What it doesn't cover:** Anthropic, Meta (WhatsApp), Sunbird, Sentry, PostHog and Vercel's own logs. Each is a processor or a transfer and is recorded under SEC-35 / **Q19**. B30 checks whether Sentry and PostHog offer EU hosting.
5. **Sign Supabase's DPA** before the first paying customer (L4).
6. **After approval, correct BUILD_PLAN §2** to "Supabase specific region Frankfurt (`eu-central-1`)".

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Specific region Frankfurt `eu-central-1` (chosen)** | In the EU; Supabase's GDPR guidance points to a specific EU region; the API can sit in the same city | Latency from Kampala not yet measured (Q24) |
| B. General "Europe" region | One click | May place the project in London or Zurich, which are not in the EU |
| C. London `eu-west-2` | Listed in BUILD_PLAN | Not in the EU, so BUILD_PLAN's own "EU" requirement fails |
| D. Self-host in Uganda or elsewhere in Africa | Data stays local | Supabase has no African region; self-hosting means running Postgres, Auth and Storage ourselves. That is the L6 VPS work, and is chosen only if Q9 requires local storage |
| E. Vercel's US default (`iad1`) and a US Supabase region | No configuration | Outside the EU |

## Consequences
- **Good:**
  - Where the data lives is fixed, documented and checkable in the dashboard.
  - Supabase's DPA and GDPR guidance apply.
  - API and database are in one region, so each request makes no cross-region database hops.
- **Bad / accepted risks:**
  - Data is outside Uganda. Whether that is allowed, and on what terms, is Q9 (a lawyer's answer, before the pilot).
  - Owners in Kampala see Europe-level latency on the web dashboard. The WhatsApp path is asynchronous, so it hides most of this.
- **Revisit if:**
  - Q9 requires storage in Uganda → L6 (self-hosted, Docker);
  - Q24 shows web latency above 300 ms median;
  - Supabase opens an African region.

## Verification
- **Before B02:** Q24's measurements are saved in docs/facts.md.
- **B02:** the Supabase dashboard shows region `eu-central-1`. Save a screenshot path in memory.md.
- **B01:** the deployed `api` function reports the Frankfurt region (deployment details or a `/health` field). Save the command and its output.
- **L4:** the signed DPA is stored, and the privacy policy lists every processor named in Decision 4.
