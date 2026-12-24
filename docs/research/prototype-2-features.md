# Prototype 2: how useful is each feature?

> Researched 2026-12-24 (session 202). **Prototype 2** = the 14 competitor features from the user's handover of the same day, plus two POS features the user added (B39, B40). The list and IDs are in [BUILD_PLAN §6](../BUILD_PLAN.md); sources are the V-rows in [facts.md](../facts.md). This file holds the judgement: what each feature is worth to Kitabo, how sure we are, and what to build first.

## In short

1. **Build B31, then B32.** Kitabo already captures well but gives little back. These two, with B24, give the owner a reason to open the chat each week, and none of them needs samples or a paid key to start.
2. **The frontend can start.** F01–F04 aren't affected. Before F05 (Home), F06 (Transactions) and F09 (Reports) are built, four features need small additions to the approved Figma screens (see "Screens").
3. **Two features are worth less than the handover suggests:** the EFRIS number in B14, and stock counts (B38).
4. **Nobody has measured the demand in Kampala.** No source we could open says how many Ugandan shops sell on credit, or what a feature like these does to their profit. The 5 pilot shops are the real test.

## What the evidence says

| Finding | Source | What it means for Kitabo |
|---|---|---|
| In a Nairobi trial with over 2,000 shops, adding automatic summaries to a simple point-of-sale app made daily recording of sales and stock 7–9 percentage points more likely. The summaries didn't raise sales in the 6–8 weeks measured. App users did report higher daily sales than shops without the app, with no size given | V214 | Giving figures back keeps owners recording. This is the best support for B24 and B31. Promise better records, not more profit |
| In a Bogotá pilot, 10 of the 40 shopkeepers who answered were still using a bookkeeping app after 10 months. Most never recorded everything, which made its reports less useful | V215 | Typing kills these apps. Every feature must work from what the owner already sends |
| Across 20,000 small firms in 7 countries, record-keeping and marketing are the practices most closely tied to profit. This is a link, not proof of cause | V216 | Supports the core product. The same work doesn't single out stock control, which weakens B38 |
| Payment reminders by SMS didn't improve repayment on average. Naming a loan officer the borrower already knew cut late loans by 41% | V217 | Supports B32's design: the **owner** forwards a personal reminder. An automatic one from Kitabo would probably do little |
| Ugandan lenders say they look for steady cash flow the business can show, and for business money kept apart from personal money | V218 | Supports B25 and B26, and keeping drawings out of costs |
| 45% of Ugandan small firms surveyed in 2024 had a smartphone; 53% had neither a smartphone nor a computer | V219 | WhatsApp can't reach about half of them. Kampala may be better, but we have no figure. Recruit pilot shops that already use WhatsApp |
| In the same survey, 35% had no employees and 44% had 1–2 | V219 | Staff capture (B35) matters to many shops, but one or two extra phones is enough |
| Small-business (presumptive) taxpayers get **no deduction for expenses** | V220 | For these shops an EFRIS receipt doesn't lower the tax. See B14 |
| Rivals: Omata AI records sales, stock and customer debts in WhatsApp, and saves a sale only after the owner confirms. It is still in testing, without revenue | V223 | Credit is becoming a normal feature of WhatsApp bookkeeping. Their confirm step matches our B32 design |

## Each feature

**Value** is our judgement for an owner-run Kampala shop. **Evidence** is how well outside sources support it.

| ID | What it adds to the system | Value | Evidence | Can start now? |
|---|---|---|---|---|
| B31 Owner questions | Turns the books into answers. Creates the period totals that B25, B26 and F05 reuse, and fixes a wrong reply that owners get today | High | Good (V214) | Yes, after B24 merges |
| B24 Monday summary | A weekly reason to come back; its "Answer now" button clears waiting items, which makes every other figure better | High | Good (V214) | Built; the live step is open |
| B32 Credit book | Records money the shop is owed, which no MoMo statement shows. Stops a credit sale being booked as cash | High | Some: rivals have it, a policy brief calls credit "a way of doing business" (V222), but that brief is about selling to businesses and says retailers may be spared. **Ask the pilot shops first** | Guided wording: yes, after an ADR. Free wording: needs a paid key |
| B09, B10 MTN statements | Zero-typing capture for MTN users. Without them "balances match your MTN statement" can't be claimed | High | Not researched: no MTN and Airtel split was found | No: samples (Q10) |
| B25, B26 P&L and loan pack | The payoff that a lender sees | High | Good (V218) | B25: yes, after B31. B26: talk to one lender first (Q63) |
| B33 Any PDF, with currency | Stops payments being silently dropped or booked in the wrong currency. A correctness fix more than a feature | High for trust | Our own tests (Q46) | The currency part: yes. The reading part: paid key |
| B14 Receipts | Proof for cash costs, so profit isn't overstated | Medium | V220 and V221 cut the EFRIS part | No: photos (Q11), paid key |
| B35 Staff capture | Sales recorded while the owner is away | Medium | V219 | Yes; needs invitations |
| B27 Billing | Pays for the service | Needed for launch, not for the pilot | — | No: price (Q18) |
| B34 Accountant export | Lets an accountant use Kitabo without rekeying | Medium, low cost | Formats checked (V224) | Yes |
| B37 Tax watch | Warns before a tax band changes | Medium | V220; the timing matters (below) | No: Q1, Q3 |
| B36 Invoices | A document to send to a customer who buys on credit | Low to medium | None found for small retail | After B32 |
| B38 Stock counts | Shows what to reorder | Low for now | Weak for us: a Kenyan study links stock to profit (V225), but counting means typing every sale (V215) | Only if pilot shops ask |
| B39 Daily cash close | Brings in cash sales, which no MoMo statement shows, so profit isn't too low (Q62) | High | Our own reasoning; not researched | After B31; Q106 first |
| B40 Full till | Records each sale as it happens, with items and quantities | Unproven | Mixed: V214 for, V215 against | No: B39, B38's items, screens, Q107 |
| F07, F16 Proof and lender pages | Show that the figures can be trusted | High | V218 | Yes: Gate D2 passed 2026-12-24 |

### POS: the cash close and the till
The handover ruled out a full till. The user decided on 2026-12-24 to add the daily cash close (B39) and to keep the till as a second POS feature (B40).

- **Why B39 first:** one message a day fits "no typing", and it fills the largest known gap in the books.
- **B39's hard part is double counting.** If single cash sales were already sent that day, only the difference may be booked. If the total is lower than what was sent, Kitabo asks instead of guessing.
- **The case for B40:** shops using a simple point-of-sale app in Nairobi reported higher daily sales than shops without it. The page gives no size and doesn't say how the comparison shops were chosen (V214).
- **The case against:** in a Bogotá pilot most shopkeepers didn't record everything, and 10 of the 40 who answered still used the app after 10 months (V215).
- **What B40 needs that Kitabo lacks:** an item and price list, a quantity on each sale, a selling screen in Figma, probably offline use, and a rule for shops that must issue EFRIS receipts (V221).
- **Decide B40 on evidence:** plan it once pilot shops use B39 and Q107 is answered.

### Points that change a feature's design

- **B14, EFRIS.** URA disallows an expense without an e-receipt when the supplier must use EFRIS (V221). That matters to businesses that file a normal return, not to presumptive taxpayers, who can't deduct expenses at all (V220). Read the amount, date and supplier first, and treat the EFRIS number as optional.
- **B37, tax watch.** Keeping records saves the most just above a band edge and almost nothing at the top of a band. Worked out from URA's table (V220): up to UGX 80,000 a year at 10–30M, 120,000 at 30–50M, 220,000 at 50–80M and 540,000 at 80–150M. At exactly 30M the saving is 0. So "records save you tax" is only sometimes true, and the watch should warn near 30M, 50M, 80M and 150M. The new VAT threshold of UGX 300M (V226) is above the 150M ceiling, so most Kitabo shops never reach it.
- **"With records" has no definition** on the URA pages we read. Whether Kitabo's books count is now Q101, and the landing page's tax claim depends on it.
- **Cost of replies.** Meta gives each number 1,000 free replies a month and then charges USD 0.004 each (V201). Kitabo's shops share one number. With Q14's estimate of 111 uploads a month per shop, about 9 shops use up the free replies, and after that a shop costs at most about USD 0.44 a month, before any questions. Answers must stay at one message each.

## What has changed since the handover

It was checked at commit `3dcd519`. On 2026-12-24:

| Handover says | Now |
|---|---|
| No function adds up a period | `periodPl` exists on the B24 branch (income, costs, profit). It lacks sales on their own and totals by category |
| `Messenger` sends text and buttons only | B24 adds templates. Documents are still missing (B34, B36) |
| B24 comes after B31, waiting for template approval | B24 is built. Meta moved its template to marketing, 5.6 times the price (V213) |
| B24: free text inside the 24-hour window; ask for a statement after an empty week; compare with the week before | The user decided otherwise in the B24 plan (D2, D6): always the template, nothing after a quiet week. The comparison isn't built. **Kept as built** |
| F07 and F16 wait for Gate D2 | It passed on 2026-12-24 (Stage D branch) |
| WhatsApp prices need checking | Confirmed on Meta's own pages (V200, V201) |
| A question gets "I read 1 upload but found no payments in it" | Still true, on both branches |
| A spoken question gets "I couldn't hear 1 voice note" | Still true |

## Screens: what the approved designs don't cover

The approved Figma screens were drawn before these features were chosen.

| Feature | Screen needed | Before |
|---|---|---|
| B32 | "Owed to you" line on Home and Reports, plus a page of customers and balances | F05, F09 |
| B34 | An export action for the accountant | F06 or F09 |
| B36 | Invoice view | Later; WhatsApp only at first |
| B38 | Stock list | Only if built |
| B39 | None: WhatsApp only at first. The cash account already appears in Reports | — |
| B40 | Selling screen, item and price list | Its own design work |

B31, B33 and B24 need no screen. B35, B37, B25–B27, F07 and F16 already have theirs (Team, Tax, Reports, Loan pack, Billing, Proof, Lender).

**Recommended:** one short design session for the B32 and B34 additions, once B32's ADR is agreed and before F05. F01–F04 can go ahead now.

## Recommended order

1. Finish B24's live step and merge it.
2. **B31**, then **B32** (its ADR first). F01–F04 can run alongside.
3. The design additions for B32 and B34.
4. **B25**, **B35**, **B39**, **B34**: no sample or paid key blocks them. B39 needs one answer from the pilot shops (Q106).
5. B09, B10, B14, B33, B26, B27 and B37, each when its blocker is gone.
6. B36 and B38 only if pilot shops ask, then **B40**, the full till.

## What we couldn't check

- Pages that refused us: PwC's 2026/27 tax card, the NBER and INFORMS papers, the Guardian Nigeria article on Ava Books, and Monitor's article on loans. A Rwandan trial of marketing analytics (550 firms) appears in search results with large sales and profit gains. We couldn't open it, so nothing here relies on it.
- Kit's features and price were seen only in a search summary, not on Kit's own pages.
- URA's brochure link says "FY-2026-27", but the document inside is the FY 2023-24 issue. The current bands stay unproved (Q1).
