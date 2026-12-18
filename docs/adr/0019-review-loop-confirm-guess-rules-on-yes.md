# ADR-0019: Review loop confirms the guess; a rule only on the owner's yes

- **Status:** accepted 2026-12-17
- **Date:** 2026-12-17
- **Feature(s):** B21 (first use); F08 builds on it
- **Deciders:** user + Claude session 66 (decision), session 67 (recorded)

## Context
Rows below 0.8 confidence, or caught by a hard rule, land in `needs_review` (invariant 7). The owner has to clear them, and on WhatsApp that means taps, not typing. WhatsApp reply buttons allow at most 3 per message, 20 characters a title, and only inside the 24-hour service window (V90).

Domain §9 said a rule is created "if the owner says yes, or automatically after 2 identical corrections for the same counterparty". Flows §3 drew a single question with three kinds and put the transaction id straight into the button. Two things argue against both:
- Most unsure rows are guessed right. Asking "What was it?" with three kinds makes the owner pick even when the guess was correct, and leaves no button for "this isn't mine".
- A silent rule changes how every later row from that counterparty is booked, with no moment where the owner agreed to it. A name-keyed counterparty can merge two people (plan B21 risks), so a wrong silent rule would misfile quietly.

## Decision
The review question **shows the categoriser's guess** and asks the owner to confirm it, and a categorisation rule is **created only when the owner says yes** to an offer.

1. **Step 1:** "I think it's a Sale. Right?" with [Yes] [No, change] [Not mine]. Yes confirms the row; Not mine rejects it.
2. **Step 2** (after "No, change"): three kinds by direction. Money in: [Sale] [Loan] [My own money] (`sale`, `loan_in`, `capital_in`). Money out: [Stock] [Expense] [My own use] (`stock_purchase`, `expense`, `drawing`). The category is the country pack's default for that kind. Other kinds and precise categories are for the web (F08).
3. **Rule offer:** after the owner's **2nd answer** (a confirmation or a change, not a rejection) that ends with the same kind + category for the same counterparty, Kitabo asks "Always treat …?" [Yes] [No]. Yes creates a counterparty rule. No is recorded, and that counterparty + choice is never offered again. **No rule is ever created without a yes.**
4. Questions go **one at a time**, at most 10 per summary. Rows of a statement that does not reconcile are never asked row by row.
5. A button carries only an opaque question id (`rv:<question_id>:<action>`). The question row is checked against the sender's business, contact, step and the transaction's `needs_review` status before anything is written (SEC-07).

This replaces domain §9's "or automatically after 2 identical corrections" and flows §3's diagram.

## Options considered
| Option | For | Against |
|---|---|---|
| A (chosen): confirm the guess; rule on yes at the 2nd identical answer | 1 tap in the common case; room for "Not mine"; the owner agrees to every rule | Needs a question table and a second step for changes |
| B: pick from 3 kinds every time (flows §3 as drawn) | One step, no table | Makes the owner re-pick a correct guess; no "Not mine" |
| C: rule silently after 2 identical corrections (domain §9 as written) | Learns without asking | Changes later books without consent; a merged name key misfiles quietly |
| D: transaction id in the button, no question table | Simplest | The id points straight at a transaction; no record of what was asked, at which step, or what was declined |

## Consequences
- Good: every status change and every rule traces to one owner answer (`corrections` + `audit_log`). A tapped id is useless outside its business, contact and step.
- Good: confirmations count towards a rule, so the loop learns even when the guesses were right.
- Bad / accepted risks: WhatsApp-corrected expenses land in the pack default (`uncategorised`) until the owner refines them on the web. Name-keyed counterparties can still merge two people; the owner's yes is the guard, and F08 can delete a rule.
- What would make us revisit this: owners declining most rule offers, or asking for precise categories on WhatsApp.

## Verification
B21 pgTAP: no rule without a yes; a decline stops later offers; a foreign, answered or no-longer-`needs_review` question changes nothing. B21 api-db end-to-end: two identical answers → offer → yes → a later upload is categorised by the rule.
