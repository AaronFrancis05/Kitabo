# ADR-0026: Lenders see a shop only through a share link, never as a member

- **Status:** accepted 2026-12-23
- **Date:** 2026-12-23
- **Feature(s):** F12, F16, B26 (D6 drew it)
- **Deciders:** user (Q65) + Claude session 109

## Context
- domain.md §2 had a fourth role, `sacco_viewer`, for a lender with an ongoing relationship, beside share links for one-off lenders.
- Uganda's Data Protection and Privacy Act 2019 treats financial information as special personal data: it needs consent given freely (s.9), and only what is necessary may be processed (s.14) (V136).
- The role alone wouldn't break the law: it saw only reports shared with it, and the owner could consent. But a membership has no end date, while a link names one lender and one period, expires, and logs each opening.

## Decision
Every lender gets a share link (domain.md §11, SEC-37 to SEC-40). No invitation offers or accepts `sacco_viewer`. The value stays in the `member_role` enum, unused, because removing it means a migration for no gain. Its RLS tests stay as a backstop.

## Options considered
| Option | For | Against |
|---|---|---|
| A. Links only (chosen) | Smallest access; consent per lender; ends by itself | A regular lender needs a new link each time |
| B. Keep the lender role | Less work for a regular lender | Open-ended access; one more role to secure and explain |

## Consequences
- Good: Team has three roles; one path to test for lenders.
- Bad / accepted risks: the enum has a value nobody may use, so the invite route must reject it.
- What would make us revisit this: SACCOs that ask for monthly access, with owners who agree.

## Verification
F12's invite route refuses `sacco_viewer` (test). `check-screens.mjs` compares the Team page's roles with domain.md §2.
