# ADR-0006: Payments go through a `PaymentProvider` adapter; an admin confirms them by hand during the pilot

- **Status:** accepted (Gate A, 2026-12-14)
- **Date:** 2026-12-12
- **Feature(s):** B27 (built), B28 (admin "mark paid"); F14 shows the result
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- Shops pay a subscription in UGX. The subscription states (`trialing → active → past_due → grace → expired`) are in [domain.md](../architecture/domain.md) §13 and [flows.md](../architecture/flows.md) §5. The threats are SEC-22 and SEC-23 in [threat-model.md](../security/threat-model.md).
- Facts ([facts.md](../facts.md) → Verified facts): MTN recommends confirming a MoMo transaction's status with a GET request rather than trusting the callback.
- Still open:
  - **Q12:** which rail takes real payments, MTN MoMo Collections direct or an aggregator;
  - **Q18:** trial length, price, grace period and reminder schedule.
- The pilot is small. Building and certifying a payment integration before anyone has said they will pay is work we may throw away.

## Decision
1. **One adapter interface**, in `apps/api/src/adapters/payment.ts`:
   ```ts
   interface PaymentProvider {
     readonly id: string; // 'manual' in the pilot
     requestPayment(input: { ref: string; amount: Money; payer: E164 }): Promise<{ providerRef: string }>;
     getStatus(providerRef: string): Promise<{ status: 'pending' | 'successful' | 'failed'; amount: Money; payer: E164 | null }>;
     parseCallback(req: Request): Promise<{ providerRef: string } | null>; // a hint, never proof
   }
   ```
   `Money` is the integer type from [ADR-0008](0008-integer-money-minor-units.md).
2. **Only the verify job can mark a payment paid** (SEC-22):
   - a callback only queues a `payments` job ([ADR-0003](0003-jobs-pgmq-pg-cron.md)), and its body is ignored;
   - the job calls `getStatus` and sets `verified_at` only when the status is successful **and** amount, currency and payer match the `payments` row;
   - a mismatch sets `failed`, writes `audit_log` and alerts the admin;
   - without a callback, the job polls at +1, +5, +15 and +60 minutes;
   - `provider_ref` is unique.
3. **Pilot: `ManualProvider`.**
   - `requestPayment` returns instructions: the number to pay and the reference to quote. The bot sends them on WhatsApp.
   - The admin confirms the payment with "mark paid" in the admin API. This needs a typed reason and the external reference (for example the MoMo transaction ID). It writes `verified_by = admin` plus an `audit_log` entry, and appears in the daily admin digest (SEC-23).
   - "Mark paid" records the confirmation, and `ManualProvider.getStatus` returns what the admin recorded. The **same verify job** then checks it and sets `verified_at`. There is one code path to "paid", not two.
4. **Prices and the plan come from config**, not code (Q18).
5. **The real rail is chosen in a new ADR at B27** (Q12). Its adapter must pass the same contract tests, including the spoofed-callback test.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Adapter + manual confirmation in the pilot (chosen)** | Billing states, audit and the verify path are built and tested now; the rail can be swapped without touching business code; no provider onboarding before there are customers | The admin confirms every payment by hand; owners wait for that confirmation |
| B. MTN MoMo Collections API from day one | Automatic confirmation | Onboarding requirements and timeline not checked; Airtel Money payers would still need a second integration |
| C. A payment aggregator from day one | One integration for several wallets | Fees, coverage and payout terms not checked (Q12) |
| D. Free pilot, no billing | Least work | No signal on willingness to pay; billing code untested until launch |

## Consequences
- **Good:**
  - A spoofed "paid" callback can't activate a subscription, whichever rail we pick.
  - Every manual confirmation has a reason, a reference and an audit trail.
- **Bad / accepted risks:**
  - Manual work for the admin on every payment.
  - A human mistake in "mark paid". The reason, the reference and the daily digest make it visible.
  - An owner who pays at night waits for the admin.
- **Revisit if:**
  - about 30 shops are paying;
  - manual confirmation takes more than 30 minutes a week;
  - Q12 is answered.

## Verification
B27 and B28 tests:
- a spoofed callback alone never sets `verified_at`;
- a mismatch in amount, currency or payer sets `failed` and raises an alert;
- "mark paid" without a reason or a reference gets 400;
- "mark paid" with both sets `verified_by = admin`, writes `audit_log` and shows in the digest;
- a duplicate `provider_ref` is rejected by the database;
- one contract test suite runs against every `PaymentProvider` implementation.
