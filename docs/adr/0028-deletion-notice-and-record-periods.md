# ADR-0028: Kitabo emails lenders when a shop's data is deleted, and keeps two records for 5 years

- **Status:** accepted 2026-12-23
- **Date:** 2026-12-23
- **Feature(s):** B26, B29, F11, F13, L4, L5 (D6 drew it)
- **Deciders:** user (Q67, Q9) + Claude session 111

## Context
- ADR-0027 left open how long the two leftover records stay and whether lenders must be told.
- The Act's s.16(4) says the controller informs each person who received the data (V136). Kitabo stored only a lender's name, so it had no way to reach them.
- Tax law makes a taxpayer keep records for 5 years after the end of the tax period (V138). The user's notes cite 10 years from the National Payment Systems Act, s.63, and say it covers payment service providers. Kitabo takes payments through a provider and isn't one. The text of s.63 was not read (Q67).
- Nothing we read sets a period for a deletion record; s.18 says no longer than its purpose needs.

## Decision
1. **The owner may give the lender's email** when making a loan pack. It is optional and used only for this notice (SEC-49).
2. **After the books are gone,** Kitabo sends one email to each lender who opened a pack. It says the shop's data was deleted, with no figures and no link. Then the address is erased. A cancelled request sends nothing.
3. **No email given:** the owner gets a ready message to forward.
4. **The dead-link page stays neutral** (SEC-37).
5. **Records of payments to Kitabo** stay 5 years after the end of the tax year. **The deletion record** stays 5 years, as proof for a complaint; that number is our choice. Then both are deleted. Neither holds a name, email or phone.
6. **Germany is accepted for storage** (user). The basis is the owner's consent, because nobody has confirmed that Uganda treats Germany as equivalent (Act s.19, reg. 30). The privacy notice names Frankfurt, Germany.
7. **A data protection officer** is named and trained before the first real shop, not now. Reg. 47(2)(b) asks for one when the core activity is special personal data. The "large scale" test is only in 47(2)(a), so being small is no exception.

## Options considered
| Option | For | Against |
|---|---|---|
| A. Email the lender, owner as fallback (chosen) | Kitabo can show it told them | One more personal detail to hold for a while |
| B. The owner tells every lender | No new data | Kitabo can't show it was done |
| C. The dead link says so | Simplest | Nobody is told unless they come back; breaks SEC-37 |
| 10 years for both records | Matches the payment-company rule | Longer than any rule we found for Kitabo; s.18 |

## Consequences
- Good: a deletion has an end for lenders too, and every record has an end date.
- Bad / accepted risks: a lender with no email is told only if the owner forwards the message. An owner can mistype an address, so the email says as little as possible.
- B29 needs a way to send email. The provider is the one chosen for Q51, not a new one.
- What would make us revisit this: the lawyer's answers in L4.

## Verification
B29: the SEC-49 test (one mail per lender who opened, none after a cancel, address gone afterwards) and a job test that removes both records after 5 years. `check-screens.mjs` reads the 5 years from SEC-31.
