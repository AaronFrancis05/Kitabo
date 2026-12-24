Method: dual-agent (A: design review from pictures · B: accessibility measurements in Figma)

# D-review: critique and accessibility report

2026-12-24 · session 118 · 165 frames · [Figma file](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA) · plan: [D-review](../../plans/D-review.md)

**How far to trust this**
- `impeccable detect` reads web code and can't open Figma. A script that only measures, [a11y.figma.js](a11y.figma.js), did its job.
- A and B didn't see each other's findings. Claude then checked each fault below against Figma, a picture or the project's own decisions. The faults that didn't hold are in "Dropped".
- Both reviewers are the same kind of model as the designer, so they may share its blind spots. They may also have had the project's status board loaded. No shop owner, loan officer or screen reader user has seen these screens.
- Nothing here proves behaviour. That is listed as tests in [a11y-spec.md](a11y-spec.md).

## Verdict

**The content could only be Kitabo's. The look is quieter than it is distinctive.** The words, the honesty about doubt and the figures that agree across screens are the best part. The weak places are the moments with the most at stake: seeing that a number has proof, sharing with a bank, and paying.

There is **no P0 fault**: nothing blocks a task outright. There are **12 P1, 21 P2 and 7 P3**. P1 means fix it before that screen is built.

| | App | Lender page | Landing |
|---|---|---|---|
| **Total** | **25 / 40** | **24 / 40** | **24 / 36** |
| 1 Shows what is happening | 3 | 3 | 3 |
| 2 Speaks the user's language | 3 | 3 | 3 |
| 3 Control and undo | 3 | 2 | 3 |
| 4 Consistent | 3 | 3 | 3 |
| 5 Prevents mistakes | 2 | 2 | 2 |
| 6 Recognise, not remember | 2 | 3 | 3 |
| 7 Quick for regular users | 2 | 2 | n/a |
| 8 Only what is needed | 3 | 3 | 2 |
| 9 Helps recover from errors | 3 | 2 | 3 |
| 10 Help | 1 | 1 | 2 |

The scores are A's, from 0 to 4. They are one reviewer's judgement, not a measurement.

## What works
1. **Honesty is designed in.** "5 of 6 months balance", "A voice note is the owner's own word", "This counts MTN only", "Nobody has opened them".
2. **The figures hold together.** A added up the week, the month, the wallets, the lender's months, the tax and the statement again, and they agree. 851 figures also match the data by script.
3. **Failure states are real work.** UGX 150,000,000 fits at 360 px, and an error replaces only the block that failed.
4. **The accessibility basics pass.** No text is under 4.5:1 (lowest 4.7), no drawn control is under 44 × 44, every field has a visible label, nothing is told by colour alone, and layers are in reading order.

## Fixed in step 8 (2026-12-24)
You chose 1–9, 13, 14, 15, 17, 19, 20, 25, 27, 29 and 30. The rest is unchanged, and the scores above are from before the fixes. Pictures: [Home, Make a loan pack, Tax](before-after-1-s118.png) and [Reports, Lender](before-after-2-s118.png), before on the left; [the five new frames](new-frames-s118.png).

| # | What changed | Look at |
|---|---|---|
| 1 | A small arrow on every payment row, "See these payments" under Home's figures, and a first-time line in a new shop | [Home](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-44), [New shop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=79-403) |
| 2 | Large text drawn: nothing is cut | [Home, large text](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=209-17325) (new) |
| 3 | How the books were made under the shop's name; the voice-note share second in the trust block, for the whole period | [Lender](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-44), [desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-271) |
| 4 | The sources and the waiting items listed before consent; "See it as the lender does" | [Make](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2519), [Link ready](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2656) |
| 5 | A tick box with an error, and a form with two errors. Sentences for the other forms are in the [spec](a11y-spec.md) | [Set up your shop, errors](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=205-42) (new) |
| 6 | Focus versions for chips, a field in error, the button in a field, the toast and "Technical details" | [Controls](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=36-32), [Data](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=36-33) |
| 7 | "See the numbers", its table, and a month pointed at | [Numbers](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=207-878) (new), [desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=207-1382) (new) |
| 8 | Arrows to the month before and after | [Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44) |
| 9 | "Tax and loan pack" moved up; MTN, Airtel and Cash folded on phones | [Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44) |
| 13 | "Saved as a sale." with Undo | [Saved](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=205-670) (new) |
| 14 | "Your loan pack links stop as soon as you ask, for good, even if you change your mind." | [Delete my data](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1081), [account](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=134-1514) |
| 15 | Waiting money in and money out on their own lines; "Not counted in these figures yet." | [Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44) |
| 17 | Rounded beside "about"; the saving is worked out | [Tax](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1446) |
| 19 | "Send your September Airtel statement" opens WhatsApp | [Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44), [Tax](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1446), [Make](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2519) |
| 20 | A quiet line with a tick. It says "This week’s", because September's Airtel statement is missing | [Home](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-44) |
| 25 | A "Signing in" group: email and password | [Settings](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-556) |
| 27 | New words, still not saying whether an account exists | [Check your email](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=103-470) |
| 29 | The sentence sits below the proof | [Landing, phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-1047) |
| 30 | "Adds up", with a tick | [Lender, desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-271) |

**Every approved screen that changed**
- **Home:** all frames. **Transactions**, and **Transaction and proof:** all frames, through the shared rows and proof.
- **Account:** Check your email. **Needs your help:** nothing but the new Saved frame.
- **Reports:** all but Nothing yet. **Tax:** P Busy, W Busy, Offline. **Loan pack:** all but Loading.
- **Settings:** P and W Busy, Delete my data, Delete my account, and the staff and accountant pages.
- **Lender:** P Busy, W Busy, Stress. **Landing:** the two phone frames.
- **WhatsApp flows:** the five frames of flow 6, now slightly scrolled so the tapped row clears the bottom bar.

**The sample data grew:** the voice-note share is now 62%, for 1 Jul to 20 Dec. It was 63%, for four weeks. Like the rest of the sample shop, it is invented.

## Still open, by feature
You approved the screens on 2026-12-24 with these left as they are. Each F plan asks about its own before it builds.

| Feature | Faults |
|---|---|
| F02 parts, shop menu | 11 (help: which contact?), 31 (small phones), 35 (small grey text, look at it outdoors) |
| F03 Landing | 11, 23 (receipt photos, until B14 works), 28 (free to start: Q18) |
| F04 Sign-in and setup | 21 (connecting from a computer), 23, 26 (Luganda earlier) |
| F05 Home, F06 Transactions | 31, 35 |
| F07 Proof | 32 (receipt picture, "Open page 2") |
| F08 Needs your help | 11, 12 (hidden numbers, "I'm not sure"), 16 (17 choices), 33 (needs a bot change), 34 (ending with the new total), 36 (wide cards), 37 (small slips) |
| F09 Reports | 31 |
| F10 Tax | 18 (wording above the limit; domain.md §12 changes too) |
| F11 Loan pack | 35, 38 (one icon for working and stopped links) |
| F12 Team | 24 (change a role, cancel an invitation) |
| F13 Settings | 11, 26 |
| F14 Billing | 10 (amount, stop date, how to pay: Q12, Q18), 11, 22 (dates that disagree), 36 |
| F15 Admin | 39 (amount and period on "Mark as paid") |
| F16 Lender page | 11 |

Fault 40 (large titles) is left as it is: you approved the proof sheet in s106.

## P1: fix before the screen is built

### 1. Nothing shows that a number opens to its proof
- **Where:** [Home](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-44), [Transactions](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=80-1236), [Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44)
- **Hurts:** Every owner, above all a first-timer. They miss the one thing that sets Kitabo apart.
- **Evidence:** The payment rows on Home and Transactions hold no arrow or other sign; only "See all transactions" has one. The landing page promises "Tap an amount to see the statement line".
- **Fix:** Add the same small arrow to every row that opens, in the library part first. Add "See these payments" under Home's figures, as Reports has. Show one line the first time: "Tap a payment to see its proof".
- **Size:** Medium · found by A1

### 2. Large text cuts the main figure into a different amount
- **Where:** [Home](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-44)
- **Hurts:** Anyone who enlarges text on their phone.
- **Evidence:** With all text at 200%, "UGX 652,000" runs 80 px past the screen and shows as **"UGX 652,0"**. "MTN and Airtel" breaks into one or two letters a line, names shrink to "Sho…", and the bottom labels are cut ([picture](home-text-200-s118.png)). WCAG 1.4.4 (AA).
- **Fix:** Never clip money: let the figure wrap or shrink. Let the badge drop to its own line, let names wrap, and give the bottom bar a minimum height instead of a fixed 64 px.
- **Size:** Medium · found by B9–B12

### 3. The lender sees the profit long before the main caveat
- **Where:** [Lender, phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-44), [Lender, desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-271)
- **Hurts:** The loan officer, then the owner whose loan depends on being believed.
- **Evidence:** 63% of the sales checked are the owner's voice notes. That line starts 1,426 px down a 2,393 px page, and covers 23 Nov to 20 Dec only: UGX 4,344,500 of UGX 32,804,500 (13%), with no reason given. What Kitabo is comes in the last line ([picture](lender-and-reports-end-s118.png)).
- **Fix:** Put the split beside "5 of 6 months balance", for the whole period. Put one line under the shop's name saying how the books are made and checked.
- **Size:** Medium · found by A3, A4

### 4. The owner agrees to share without seeing everything the lender sees
- **Where:** [Make a loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2519), [Loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2175), [Link ready](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2656)
- **Hurts:** The owner. This is a consent page.
- **Evidence:** "What a lender sees" on Make has three rows. The lender also sees the 63% voice-note split and the 3 waiting items, and Make says only that the items "stay out of the pack" ([picture](loan-pack-make-s118.png)).
- **Fix:** List both on Make, and add "See it as the lender does" there and on Link ready.
- **Size:** Medium · found by A6

### 5. Ten of eleven forms show no error
- **Where:** [Set up your shop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=104-219), [Create account](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=103-326), [Make a loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2519), [Team invite](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=123-306)
- **Hurts:** Everyone, most of all people less sure of reading and typing.
- **Evidence:** Only Sign in shows one. The tick box has no error version in the [library](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=38-390), so a missed consent can't be shown. WCAG 3.3.1 (A).
- **Fix:** Add the error version of the tick box, draw Set up your shop with an empty name and an empty consent, and write the error sentence for every other field.
- **Size:** Medium · found by B8, A33

### 6. Some controls have no keyboard focus version
- **Where:** [Category chip](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=49-158), [Text field](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=38-299), [Proof viewer](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=51-562), [Toast](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=58-69)
- **Hurts:** People who use a keyboard or a switch.
- **Evidence:** Category and wallet chips, "Technical details", the button inside a field (Show password) and the toast's action have none. A field in error looks the same with and without focus. WCAG 2.4.7 (AA).
- **Fix:** Reuse the ring that Button already has. Put "Technical details" on the same row part as "See the proof".
- **Size:** Small · found by B1–B5

### 7. The chart's exact figures can't be reached
- **Where:** [Reports, phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44), [Reports, desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-446)
- **Hurts:** Screen reader users, and any owner who wants July's figure.
- **Evidence:** None of the 5 charts has a table or a drawn tooltip, though the library's own note says every chart has its numbers in a table. WCAG 1.1.1 (A).
- **Fix:** Add "See the numbers" under the chart, opening month, money in and money out. Draw the tooltip once.
- **Size:** Medium · found by B6

### 8. Reports can't show an earlier month
- **Where:** [Reports, phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44), [Reports, desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-446)
- **Hurts:** The owner and the accountant.
- **Evidence:** The only controls are Week, Month and Tax year. Nothing leads to November.
- **Fix:** Add previous and next beside "December, up to the 20th".
- **Size:** Medium · found by A7

### 9. Tax and Loan pack sit at the very end of Reports
- **Where:** [Reports, phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44)
- **Hurts:** An owner sent by a bank or worried about tax.
- **Evidence:** They start 2,758 px down a 3,026 px page, about three screens. They aren't in the bottom bar, the shop menu or on Home.
- **Fix:** Move the card under the three main figures. Show "All wallets" and fold the MTN, Airtel and Cash tables.
- **Size:** Medium · found by A8

### 10. Payment gives no amount, no stop date and no way through
- **Where:** [Payment late](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1647), [Trial](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1363), [Checking](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1569), [Ended](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1753)
- **Hurts:** The owner. "It stops if you don't pay" with no date reads like a threat.
- **Evidence:** No frame has a price or the day Kitabo stops, and none shows choosing how to pay, a failed payment or a paid state.
- **Fix:** **Needs your decision first:** price, grace period and how people pay (Q12, Q18). Then: "UGX … for one month. Kitabo stops on …", plus the three missing screens. It can wait for F14.
- **Size:** Large · found by A2

### 11. There is no help anywhere
- **Where:** [Shop menu](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=180-9134), [Settings](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-556), [Statement doesn't add up](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-7042), [Landing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-1047)
- **Hurts:** Everyone who gets stuck. An owner who already sent the original PDF has nothing left to try.
- **Evidence:** No Help or contact in the menu, Settings, Billing, the statement error, the lender's page or the landing footer.
- **Fix:** **Needs your decision first:** which contact to show. Then one "Get help" row in the menu and footer, and "Already sent the original? Tell us" on the statement error.
- **Size:** Medium · found by A10, A12, A4

### 12. A payment from a hidden number can't be recognised
- **Where:** [Needs your help](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-5902), [New shop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-7266), [Question 1](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=173-1732)
- **Hurts:** The owner, who may guess, and the guess goes in the books.
- **Evidence:** "You received UGX 80,000 from 2567XXXXX418" has no name, wallet or time, and there is no "I'm not sure".
- **Fix:** Add the wallet and time on the web card: small. **Needs your decision:** whether the owner may see the full number (rule 12 hides it), and whether to add "I'm not sure", which changes the bot too.
- **Size:** Small, then medium · found by A9

## P2: worth fixing

### 13. Answering shows no "Saved" and no undo
- **Where:** [Needs your help](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-5902), [Rule offer](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-6755)
- **Hurts:** Someone interrupted or using one hand.
- **Evidence:** The library has a toast, but no screen uses it. The books already allow undo (flows.md).
- **Fix:** Draw "Saved as a sale. Undo" once.
- **Size:** Small · found by A18

### 14. Deleting doesn't say loan links stop at once and for good
- **Where:** [Delete my data](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1081), [Delete my account](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=134-1514), [Requested](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1249)
- **Hurts:** An owner with a loan application open.
- **Evidence:** The page says "You can change your mind until 24 Dec". Only the next page says the links "have stopped for good".
- **Fix:** Before the button: "Your loan pack links stop now, even if you change your mind.".
- **Size:** Small · found by A5

### 15. Two sums for the same waiting items
- **Where:** [Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44)
- **Hurts:** The owner.
- **Evidence:** "3 items… (UGX 143,000)" adds all three. "Waiting for your answer +UGX 17,000" takes the costs from the sale. Both are right, but nothing explains it.
- **Fix:** Split the line into waiting money in and waiting money out. Say "not counted yet" beside the item count.
- **Size:** Small · found by A14

### 16. The change sheet offers 17 choices at once
- **Where:** [Change answer](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-6404)
- **Hurts:** The owner, one-handed.
- **Evidence:** 3 buttons and 14 chips, with no "Something else".
- **Fix:** Show the 4 or 5 likeliest, then "See all".
- **Size:** Medium · found by A17

### 17. Tax doesn't show how it got UGX 400,000
- **Where:** [Tax](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1446)
- **Hurts:** The owner.
- **Evidence:** The working covers UGX 295,271 only, so "Your records save you about UGX 104,729" can't be followed. "About" with exact shillings is also odd.
- **Fix:** Add the "without records" working. Round to the nearest 1,000 beside "about", and keep exact figures in the working.
- **Size:** Small · found by A19

### 18. "Above the presumptive limit" is accountant's language
- **Where:** [Above the limit](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1945)
- **Hurts:** An owner whose shop is growing.
- **Evidence:** PRODUCT.md rules out jargon at first read. The phrase comes from domain.md §12, so that changes too.
- **Fix:** "Your shop is too big for this tax estimate. An accountant can help." with "Invite your accountant".
- **Size:** Small · found by A20

### 19. The missing September statement can't be fixed where it is reported
- **Where:** [Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-44), [Tax](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1446), [Make a loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2519)
- **Hurts:** An owner about to borrow.
- **Evidence:** It is plain text in all three places.
- **Fix:** A row: "Send your September Airtel statement", opening WhatsApp.
- **Size:** Small · found by A21

### 20. "Balances match" looks like a button and isn't explained
- **Where:** [Home](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-44)
- **Hurts:** A first-timer.
- **Evidence:** A 168 × 36 pill right under the "Answer" button, with no period.
- **Fix:** "Matches your MTN and Airtel statements, up to 20 Dec", as a quiet line with the tick.
- **Size:** Small · found by A22

### 21. Connecting WhatsApp from a computer isn't drawn
- **Where:** [Waiting, phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=104-472), [Confirming, desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=104-564)
- **Hurts:** Someone signing up on a laptop.
- **Evidence:** On the phone, Open WhatsApp has the message ready. The desktop code step has no frame, and no number to send the code to.
- **Fix:** Draw it, with the number and a QR code.
- **Size:** Medium · found by A13

### 22. The payment flow's dates contradict each other
- **Where:** [Late](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=173-2225), [Checking](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=173-2341), [Received](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=173-2270)
- **Hurts:** The owner, and whoever builds F14.
- **Evidence:** Late since 18 Dec, then "still free until 10 Jan 2027", then "on until 31 Jan 2027".
- **Fix:** Two flows, each with its own dates.
- **Size:** Medium · found by A28, known

### 23. Three places invite receipt photos the bot can't read yet
- **Where:** [Connected](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=104-615), [WhatsApp, connected](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=173-545), [Landing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-1047)
- **Hurts:** A new owner whose first try would fail.
- **Evidence:** Reading photos is B14, which waits for samples.
- **Fix:** Build B14 before opening sign-ups, or leave out "a receipt photo" until then.
- **Size:** Small · found by known

### 24. Team: no way to change a role or cancel an invitation
- **Where:** [Team](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=123-44), [Remove](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=123-403)
- **Hurts:** The owner.
- **Evidence:** Only Invite and Remove are drawn.
- **Fix:** A small sheet per person: change role, send again, cancel, remove.
- **Size:** Medium · found by A29

### 25. Settings doesn't show your email or password
- **Where:** [Settings](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-556)
- **Hurts:** The owner.
- **Evidence:** It has the shop, WhatsApp, language, agreements and data only.
- **Fix:** Add a "Signing in" group.
- **Size:** Small · found by A30

### 26. Luganda appears only after signing up in English
- **Where:** [Create account](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=103-326), [Set up your shop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=104-219), [Landing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-1047)
- **Hurts:** Owners who read Luganda better, at the moment they give consent.
- **Evidence:** The only choice is in Settings.
- **Fix:** **Needs your decision:** offer it on Create account and setup when F13's reviewed Luganda is ready.
- **Size:** Medium · found by A26

### 27. "If you can open a new account with…" sounds like doubt
- **Where:** [Check your email](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=103-470)
- **Hurts:** A first-timer.
- **Evidence:** It is worded so as not to reveal who has an account (Q52), and that has to stay.
- **Fix:** "Look for a link in nakato@example.com. It works for 1 hour. No email? You may already have an account: sign in.".
- **Size:** Small · found by A27

### 28. The landing page doesn't say it starts free
- **Where:** [Landing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-1047), [Trial](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1363)
- **Hurts:** A visitor deciding whether to trust it.
- **Evidence:** "What does it cost?" gets "You see the price before you pay", while Billing says "free until 10 Jan 2027".
- **Fix:** **Needs your decision** (Q18). Then "It's free to start" in that answer and under the button.
- **Size:** Small · found by A11

### 29. On a phone, a sentence splits the landing page's proof
- **Where:** [Landing, phone](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-1047)
- **Hurts:** A visitor.
- **Evidence:** "If a statement doesn't add up…" sits between the row (4,366 px) and the proof it opens (4,555 px).
- **Fix:** Move it below the proof.
- **Size:** Small · found by A25

### 30. "Balance" reads like a missing number
- **Where:** [Lender, desktop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-271)
- **Hurts:** The loan officer.
- **Evidence:** Five cells under "Statements" say only "Balance".
- **Fix:** "Adds up", with a tick.
- **Size:** Small · found by A24

### 31. Small phones: a split word, narrow chart columns, labels on the edge
- **Where:** [Home](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-44), [Reports, 360 px](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-2117)
- **Hurts:** Owners of small phones.
- **Evidence:** At 320 px "Transactions" breaks as "Transacti / ons" ([picture](nav-320-s118.png)). Chart columns are 41 px apart at 360 px, against our 44. "Needs your help" ends at the very bottom of the bar.
- **Fix:** Drop the side padding of the labels on small screens, make the bar taller, and show fewer months below 390 px.
- **Size:** Small · found by B7, B13, A34

### 32. The receipt proof can't be judged yet
- **Where:** [Needs your help](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=91-3957), [Statement](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=91-3429)
- **Hurts:** The owner and the accountant.
- **Evidence:** The receipt is a grey box saying "Receipt photo goes here". The statement proof redraws the lines and has no way to open the page itself.
- **Fix:** Use a sample receipt picture, and add "Open page 2".
- **Size:** Medium · found by A23

### 33. "You paid UGX 18,000 to Milk for the shop"
- **Where:** [Needs your help](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-5902), [Question 3](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=173-1887)
- **Hurts:** Everyone, more so second-language readers.
- **Evidence:** The bot puts any description after "to" (review.ts:200), so the wording comes from code.
- **Fix:** "You paid UGX 18,000 for: Milk for the shop." It needs a bot change, then the frames.
- **Size:** Small · found by A16

## P3: small

| # | Fault | Where | What to do | Found by |
|---|---|---|---|---|
| 34 | Finishing the questions feels flat | [All done](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-7433), [All answered](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=173-1971) | Give the new total: "You earned UGX 669,000" | A32 |
| 35 | Small grey text carries dates and expiry | [Loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2175), [Transactions](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=80-1236) | It passes contrast (4.7:1) at 13 and 14 px. Look at it outdoors on a cheap phone before changing it | A31 |
| 36 | Desktop pages stretch | [Billing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1475), [Needs your help](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-6187) | Label and value sit at opposite ends of 976 px, and the question cards leave the right third empty. Use a narrower column | A35 |
| 37 | Small slips in the text | [Rule offer](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-6755), [Statement doesn't add up](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-7042) | Straight and curly apostrophes mix, and "I" and "Kitabo" both speak on one screen | A36 |
| 38 | Working and stopped loan links share one icon | [Loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2175) | Use a different icon for a stopped link | A37 |
| 39 | Admin: "Mark as paid" has no amount or period | [One shop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-894), [Shops](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-772) | Add both. "2 of 5 shops need a payment" also counts a shop still in its last days | A38 |
| 40 | Titles larger than the answers | [Loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2175), [Team](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=123-44), [Statement proof](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=91-3429) | These pages have no main figure, so the title leads. You approved the proof sheet in s106. Suggest leaving them | known, B |

## The WhatsApp flows
Only order, length and dead ends were judged, because the bot's wording is fixed in code.
- **The best is flow 3,** one question at a time. Flow 4 takes three answers in about two minutes.
- **Dead ends in the wording:** "OK, not connected." and "I already have your answer for that one." don't say where to go next. No frame shows a wrong PDF password.
- **An unbalanced statement gives two orders:** resend the file, and answer 27 payments. This is the bot bug already found in D7.
- **The weekly message stops at "Got it: an expense."** It never gives the new total (fault 34).
- **Flow 1 skips "Check your email",** so the prototype looks shorter than real sign-up.

## Dropped, and why
| Claim | Why it doesn't hold |
|---|---|
| The change sheet is missing "Shop supplies" (A) | It is left out on purpose: the owner has just said no to that guess |
| Too many "Estimate, not tax advice" labels (A) | Every tax figure must carry the label (rule 14) |
| "Answer now" under "Nothing needs your answer" is a mistake (A) | Decided in B24: the template is fixed, so the button is always there, and tapping it gets a reply. If you want it changed, do it before the template goes to Meta (B24 step 11) |
| Settings needs a switch for the Monday message (A) | You decided on typed STOP and START only (s116) |
| The password path ends with no result (A) | The prototype goes on to the statement summary |
| The question gives no day (A) | It does: "18 Dec 2026: you received…". The wallet and time are missing (fault 12) |
| The delete page hides that loan links stop (A) | It lists it under "What goes". What is missing is that they stop at once and for good (fault 14) |
| Small grey text fails contrast (raised by A as a worry, not a measurement) | The lowest is 4.7:1, above the 4.5 needed. Size in sunlight stays open (fault 35) |
| 14 kinds of script alarm (B) | For example, "See the proof" is really a 48 px row, and card edges and grid lines are decoration. Claude checked "Technical details", "See these payments" and "See the proof", and accepts B's reading of the rest |

## Already known before this review
"Needs your help" touching the bottom edge (now in fault 31), the late payer's dates (fault 22), the receipt photo promise (fault 23) and the large titles (fault 40). A found the first two without being told.

## Which frames were looked at
A opened 195 of 206 pictures. B measured all 165 frames.

| Part | Looked at | Which | Measured only |
|---|---|---|---|
| Home | 8 | P Busy, W Busy, P New shop, P Nothing yet, P Loading, P Error, P Offline, S Stress | – |
| Transactions | 10 | P Busy, W Busy, P Filters, P New shop, P Nothing yet, P Nothing matches, P Staff, P Error, P Offline (first of 2 parts), S Stress | P Loading |
| Transaction and proof | 7 | P Statement, W Statement, P Needs your help, P Two sources, P Loading, P Couldn’t load, S Stress | – |
| Needs your help | 11 | P Busy, W Busy, P Change answer, P Rule offer, P Statement doesn’t add up, P New shop, P All done, P Loading, P Error, P Offline, S Stress | – |
| Shop menu | 4 | P Owner, W Owner, P Staff, W Staff | – |
| Account | 15 | Sign in P, Sign in W, Sign in P Wrong password, Create account P, Create account W, Check your email P, Reset password P, New password P, Set up your shop P, Set up your shop W, Set up your shop S Stress, Connect WhatsApp P Waiting, Connect WhatsApp W Confirming, Connect WhatsApp P Connected, Connect WhatsApp P Sign in again | – |
| Reports | 7 | P Busy, W Busy, P New shop, P Nothing yet, P Error, P Offline (first of 3 parts), S Stress | P Loading |
| Tax | 7 | P Busy, W Busy, P Too early, P Above the limit, P Error, P Offline (first of 2 parts), S Stress | P Loading |
| Loan pack | 11 | P Busy, W Busy, P Make, P Link ready, P Who opened it, P Stop sharing, P Nothing yet, P Loading, P Error, P Offline, S Stress | – |
| Team | 7 | P Busy, W Busy, P Invite, P Remove, P Error, P Offline, S Stress | P Loading |
| Settings | 10 | P Busy, W Busy, P Disconnect, P Delete, P Delete account, P Delete requested, P Staff, W Staff, P Accountant, P Staff, delete account | – |
| Billing | 5 | P Trial, W Trial, P Waiting for payment, P Payment late, P Ended | – |
| Lender | 5 | P Busy, W Busy, P No longer active, P Couldn’t load, S Stress | – |
| Landing | 3 | W 1440, P 390, S 360 | – |
| WhatsApp flows | 46 | 1.01, 1.02, 1.03, 1.04, 1.05, 1.06, 1.07, 1.08, 1.09, 1.10, 1.11, 2.01, 2.02, 2.03, 2.04, 2.05, 3.01, 3.02, 3.03, 3.04, 3.05, 3.06, 3.07, 3.08, 3.09, 3.10, 3.11, 4.01, 4.02, 4.03, 4.04, 4.05, 4.06, 4.07, 4.08, 5.01, 5.02, 5.03, 5.04, 5.05, 5.06, 6.01, 6.02, 6.03, 6.04, 6.05 | – |
| Admin | 5 | W Authenticator code, W Shops, W One shop, W Reason before documents, W System health | – |
| **Total: 165** | **161** | | **4** |

P is phone, W is desktop, S is the 360 px stress frame. In the WhatsApp row, 1.05 means flow 1, frame 5.
