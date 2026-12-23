# ADR-0050: Any message Kitabo starts goes through one SQL gate, checked again at send time

- **Status:** accepted 2026-12-23 (approved by the user with the B24 plan, session 200)
- **Date:** 2026-12-23
- **Feature(s):** B24 (Monday summary); B27 (payment reminders) reuses it
- **Deciders:** user + Claude session 200

## Context
- Until B24, Kitabo only answered. A message Kitabo starts needs an approved template outside the 24-hour window ([V85](../facts.md), [V202](../facts.md)), an opt-in that names the business ([V208](../facts.md)), and costs USD 0.004 each ([V200](../facts.md)).
- The setup step already records the `wa_templates` consent for each shop (B19, ADR-0023). Nothing read it before B24.
- A job can wait for hours in a queue. In that time the owner can type STOP, revoke the opt-in or disconnect the number, so a check made when the job was queued proves nothing when it runs.
- B27 will send payment reminders to the same people. STOP on the Monday summary must not stop those (plan B24, D1).

## Decision
The database decides, in the transaction that opens the outbound row, whether a message Kitabo starts may go out. The job only computes and sends.

1. **One recipient gate:** `private.wa_start_recipient(business)` returns the WhatsApp address of the shop's **owner**, or the reason there is none. It checks that the owner's own number is connected to this shop (`no_link`) and that the owner's `wa_templates` consent for this shop is active (`no_opt_in`). Staff numbers never qualify.
2. **One switch per kind of message.** Each kind has its own switch and checks it next to the gate. The Monday summary's is `businesses.weekly_summary_enabled` (`off`). STOP turns off that kind only and leaves the consent alone.
3. **Checked twice.** When the job is queued, to avoid useless jobs; and again in the function that writes the outbound row, which is the check that counts.
4. **Always a template,** even inside an open 24-hour window, so there is one path to test (plan B24, D6).
5. **The outbound row carries** `business_id` (from the job row), `category` and `template_name`, under a natural idempotency key (`wk:<business_id>:<week_start>`).
6. **Template errors are not retried** (132000, 132001, 132012, 132015, 132016, 132018, 131042; [V207](../facts.md), [V211](../facts.md)). They would fail the same way for every shop.

## Options considered
| Option | For | Against |
|---|---|---|
| One SQL gate, checked when the outbound row is written (chosen) | No gap between check and send record; pgTAP proves it; B27 reuses it | Rules live in SQL, so a change is a migration |
| Check in the TypeScript job | Easier to change | A gap between the check and the send row; each new job can forget a rule |
| STOP revokes the `wa_templates` consent | One switch for everything | Payment reminders stop too, and the owner didn't ask for that |

## Consequences
- **Good:** STOP, a revoked opt-in and a disconnect all take effect up to the moment of sending. A new kind of message can't skip the opt-in without skipping the function that gives it the address.
- **Bad / accepted risks:** STOP in the few hundred milliseconds between the gate and Meta's answer comes too late for that one message. A crash after Meta accepts and before the wamid is saved can send one duplicate, the risk ADR-0018 already accepts.
- **What would make us revisit this:** a message to someone other than the owner, more than one number per person, or a second messaging channel.

## Verification
- pgTAP `120_b24_weekly_summary`: each skip reason, the opt-in revoked after queueing, a STOP from another shop's number. Dropping the opt-in check makes it fail (SEC-48).
- api-db test: one Monday → one template; STOP; the next Monday → none.
