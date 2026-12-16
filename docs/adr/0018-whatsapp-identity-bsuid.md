# ADR-0018: WhatsApp identity = BSUID; messaging tables in `private`

- **Status:** accepted 2026-12-16
- **Date:** 2026-12-16
- **Feature(s):** B18 (first use); B19, B20, B23, B24, B28, B29 build on it
- **Deciders:** user + Claude session 42 (decision), session 43 (recorded)

## Context
Meta now gives every WhatsApp user a **business-scoped user ID (BSUID)**, `<ISO country>.<up to 128 alphanumerics>`, and support for it is required (V82). The phone (`wa_id`, `from`) is "included if the phone number is available", so a username-only user arrives with no phone at all (V82). Meta accepts `recipient: <BSUID>` for sends (V82, V83). A BSUID means nothing outside our WhatsApp account.

Domain §9 says a raw phone is never stored: only `phone_hash = HMAC-SHA256(pepper, phone)` and a mask. Domain §14 put `inbound_messages` and `outbound_messages` in `public` with `business_id null` rows before a sender is linked. Invariant 1 forbids rows without `business_id` in `public`, and [ADR-0015](0015-infra-tables-without-business-id.md) admits only disposable, HMAC-keyed infra tables to `private`. Message records are neither disposable (SEC-20 needs them) nor keyed by a hash (we must reply to the sender).

The web app never reads these tables. The worker and, later, the admin API (B28) do, both under `apps/api/src/system/**`.

## Decision
The WhatsApp address of a person is their **BSUID, stored raw**. Phones are stored only as `phone_hash = HMAC-SHA256(PHONE_HASH_PEPPER, "phone:" + E.164)` (hex) plus the `2567XXXXX123` mask. Messaging tables are a **second class of `private` table** alongside ADR-0015's:

**System identity and audit tables** may omit `business_id` (or hold it null until linked) if, and only if:
1. They meet ADR-0015 rules 1, 2 and 5: `private` schema, RLS on with no policies, privileges revoked from `anon`, `authenticated` and `service_role`, reached only through `SECURITY DEFINER` functions with `search_path = ''` owned by `kitabo_definer`, and proved by pgTAP.
2. The only raw identifier they may hold is a BSUID, checked by `^[A-Z]{2}\.[A-Za-z0-9]{1,128}$`. Never a raw phone, name or username.
3. They are **not** disposable: rows are kept until delete-my-data (B29) removes them.
4. A `business_id` is set only by a system path from verified identity (B19's link), never from a webhook payload (SEC-26).

| Table | Functions | Granted to | Feature |
|---|---|---|---|
| `private.wa_contacts` | `private.wa_store_batch`, `private.wa_window_open` | system role | B18 |
| `private.inbound_messages` | `private.wa_store_batch` | system role | B18 |
| `private.outbound_messages` | `private.wa_outbound_begin`, `private.wa_outbound_finish`, `private.wa_store_batch` (statuses) | system role | B18 |

This supersedes domain §14's placement in `public`, its `from_hash`/`to_hash` columns and its `business_id null` rows.

A send that Meta accepts but whose `wamid` we fail to record may be repeated once on retry, because Graph's send call takes no idempotency key (V83). We accept that for the prototype.

## Options considered
| Option | For | Against |
|---|---|---|
| A (chosen) BSUID raw in `private`; phones HMAC + mask | Reaches username-only users; a BSUID is useless outside our account; keeps "raw phone never stored"; no Data API exposure | A second exception class to invariant 1; admin reads need definer functions (B28) |
| B Encrypt the phone and send by `to` | Works with older docs and auth templates | Breaks "raw phone never stored"; a key to rotate; can't reach username-only users (V82) |
| C Tables in `public` with `business_id null` + RLS | Readable by the web app later | Invariant 1 forbids null `business_id` in `public`; pre-link rows would need a policy nobody matches |

## Consequences
- Good: one address that always exists; phones stay hashed everywhere; messaging records are invisible to every API role; storing and queueing a delivery is one transaction (invariant 8).
- Bad / accepted risks: a user who changes number gets a new BSUID; we re-key on the `system` message with `previous_user_id` (V82), and miss it if that message is lost. One-tap, zero-tap and copy-code auth templates can't use a BSUID (V82), so B23 must check its template type. One possible duplicate send per unrecorded `wamid` (above).
- What would make us revisit this: Meta dropping BSUID sends; a need for the web app to read message history directly; a regulator asking for the raw phone.

## Verification
- `supabase/tests/database/070_whatsapp.test.sql`: RLS on, zero policies, no privileges for the 3 roles on the 3 tables; BSUID check refuses a phone-digit string; a payload `business_id` lands nowhere; same batch twice → 1 row and 1 job; statuses never move back.
- `apps/api/test/system/whatsapp/identity.test.ts` pins a phone-hash vector, so B19 and B23 hash the same way.
- Security advisors show INFO only after the migration is pushed (V56).
