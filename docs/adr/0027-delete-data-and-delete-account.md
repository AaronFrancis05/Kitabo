# ADR-0027: Deleting the shop's data and deleting the account are two separate requests

- **Status:** accepted 2026-12-23
- **Date:** 2026-12-23
- **Feature(s):** B29, F13, L4 (D6 drew it)
- **Deciders:** user (Q66) + Claude session 109

## Context
- The user's rule: follow the data protection law and retention rules; deleting the account removes all related data; deleting the app's data does not delete the sign-in account.
- The law (V136, V137): data may not be kept longer than its purpose needs, unless a law, a lawful purpose, a contract or consent allows it (Act s.18(1)); deletion must prevent reconstruction (s.18(5)); the person is told the decision in writing within 7 days (reg. 29(2)); everyone who received the data is told (Act s.16(4)).
- SEC-31 already promised deletion within 7 days.
- `audit_log` is append-only (invariant 13) and has no cascade from `businesses`: B03 left that to B29.

## Decision
1. **Delete my data:** removes the shop with its books, files, loan packs, WhatsApp connection and team access. The owner's sign-in account stays, so they can start again.
2. **Delete my account:** does the same and then removes the sign-in account. Team members' own accounts stay. A staff member or accountant who deletes their account leaves the shop's books in place, without their name.
3. **3 days to change their mind.** On the request, new documents are refused and share links die for good; the owner can still see and download the books. After 3 days deletion runs, and it finishes by day 7.
4. **What stays:** a record of the request and when it was done, and records of payments to Kitabo, with no name, email or phone. Backups roll off on their schedule. A PDF a lender already downloaded is out of Kitabo's reach.
5. Books are not kept "in case of a tax check". The screens offer a download first.

## Options considered
| Option | For | Against |
|---|---|---|
| A. Two requests, 3 days to cancel (chosen) | Matches what each person means; survives a wrong tap or a stolen phone; leaves 4 days for the job and its retries | Two pages to explain |
| B. One button for everything | Simplest | Someone who wants a fresh start loses their account |
| C. No way back | Fast | A mistake loses the books for good |
| D. Cancel until day 7 | Longest | No spare time if the job fails |

## Consequences
- Good: a plain promise that the law's time limit fits.
- Bad / accepted risks: B29 must scrub names and phones from the audit rows it keeps, without breaking invariant 13. It needs its own design and the user's yes.
- What would make us revisit this: the lawyer's answers in L4 (Q67). How long the records stay and how lenders are told: [ADR-0028](0028-deletion-notice-and-record-periods.md).

## Verification
B29: after each kind of request, a test finds no row or file for the shop, and finds the sign-in account present (1) or gone (2). Cancel on day 3 works and on day 4 doesn't. `check-screens.mjs` reads the 3 and 7 days from SEC-31 and fails if the two pages mix up the sign-in account.
