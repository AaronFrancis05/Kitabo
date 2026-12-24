# Copy review: what Kitabo says on WhatsApp

D7 step 2, 2026-12-23 (s116). Every text the bot can send today, read against PRODUCT.md (plain, short, the owner's own words) and the rule of one idea per sentence. **Nothing here changes the bot.** The prototypes show today's words. "Change" rows are proposals for a backend session, in order of importance.

Readers: shop owners in Kampala, often reading on a small phone between customers, in English as a second language.

## Change

| # | Where | Today | Proposed | Why |
|---|---|---|---|---|
| 1 | Summary, statement doesn't add up (`summary.ts`) | "1 statement doesn't add up, so I've put its payments aside. Please resend the original PDF. 27 payments need your answer before they go in your books." | "Your statement doesn't add up, so I've put its 27 payments aside. Please send the original PDF again." Count only the rows that will really be asked | **A bug, not only wording.** Kitabo never asks about these rows (ADR-0019, B21 D4), so the owner waits for questions that never come |
| 2 | Connected (`connect/code.ts`) | "Connected. Send a statement, a receipt photo or a voice note." | "Connected. Send a statement PDF, or forward a MoMo SMS." Add receipts and voice notes back when they work | Today a receipt photo gets the answer "Reading receipts is coming soon", straight after Kitabo asked for one (B14) |
| 3 | Last question answered (`review-loop.ts`) | "Got it: an expense." and then silence | Add "That was the last one." | The owner can't tell whether another question is coming |
| 4 | Rule offer (`review.ts`) | "That's twice you've told me Okello Restaurant is Sales. Should I always put Okello Restaurant under Sales?" | "You've put Okello Restaurant under Sales twice. Should I always do that?" | A restaurant isn't "Sales"; the name comes twice |
| 5 | Guess (`review.ts`) | "I think it's a sale (Sales). Is that right?" | "I think it's a sale. Is that right?" Keep the category when it adds something, as in "an expense (Shop supplies)" | The bracket says the same word again |
| 6 | Summary, first line (`summary.ts`) | "I read 1 upload and found 27 payments." | "I read your statement and found 27 payments." | "Upload" is a computer word; the owner sent a statement |
| 7 | Old button (`review.ts`) | "I already have your answer for that one." | Add "You can change it on the Kitabo web page." once F07 is live | It ends without a way to fix a wrong tap |

## Keep

| Where | Text | Note |
|---|---|---|
| Sign-up link | "Kitabo works with an account. Sign up at …, then connect this WhatsApp from the web." | Says what to do, in order |
| Connect question | "Connect this WhatsApp to the Kitabo account … (shop: …)? Only say yes if this is your own account." | Names the account and the shop; the warning is a security rule (SEC-19) |
| Connect: declined, already connected, connected elsewhere, code didn't work, trouble | | "That code didn't work" must not say why (SEC-21) |
| Summary: balances, already in your books, nothing needs your answer, couldn't read | | "Balances" is explained in the same sentence |
| Change question and buttons | "What was it?" Sale, Loan, My own money; Stock, Expense, My own use | The owner's own words |
| Answers | "Got it: a sale." · "OK, I've left it out of your books." · "Done. From now on I'll put … under …" · "OK, I'll keep asking." | Each confirms what happened |
| Locked PDF, all seven replies | "…I use it once to read the file and never keep it." | The promise matters more than the length |
| File problems, all seven replies | "I already have this file, so I haven't added anything again." and so on | What happened, then what to do |
| Voice notes: language, saved, heard but no amount, couldn't hear | "Please type it with numbers, like: paid sugar 45,000." | The example does the teaching |
| Daily limit | "Got it. I'll finish reading these tomorrow morning." | Settles ADR-0013's open copy point: it is right, because reading starts again after midnight |

## New messages (final wording, for B24 and B27)

| Message | Text |
|---|---|
| Weekly, the one template | Your week, {{week}} / {{result}} / Money in: {{in}} / Money out: {{out}} / {{waiting}} / This counts only what you sent and answered. Loans, your own money and transfers are left out. |
| A normal week | You earned UGX 652,000 · 3 items still need your answer (UGX 143,000) |
| Costs more than sales | Your costs were more than your sales: UGX 81,000 · 1 item still needs your answer (UGX 80,000) |
| Nothing waiting | Nothing needs your answer (no full stop, because it is a value) |
| Footer of the weekly message | Reply STOP to end this Monday summary. |
| Button | Answer now |
| After STOP | Done. I won't send the Monday summary any more. Reply START to get it again. |
| Free time ends | Kitabo is free for your shop until 10 Jan 2027. After that, Kitabo stops reading new documents. Your books stay open. |
| Payment late | Your Kitabo payment was due on 18 Dec 2026. Kitabo still reads what you send, but it stops if you don't pay. |
| Button of both | Open billing |
| Payment received | Payment received. Kitabo is on until 31 Jan 2027. |

**Why these words**
- The weekly message leads with what the shop earned, in the words the landing page promises.
- It says "items", as Home does. D5's draft said "payments" and "Last week you earned"; it is replaced on `06 WhatsApp`.
- The reminders give the date and what happens next. They never say "renew" (V144).

**One template, final text (chosen by the user on 2026-12-23, relayed from the B24 session; B24 uses the same).** One fixed template with the same lines and the same button every week, and typed STOP only, with no stop button.
- The whole result line is one value, so a week with a loss says "Your costs were more than your sales" and never "You earned nothing".
- The last line is the same every week. It says that cash the owner never sent, and items still waiting, aren't in the figures, and that loans, the owner's own money and transfers never count as earnings. It also keeps the message from ending in a value, which Meta refuses.
- The footer and the reply name the Monday summary, because STOP doesn't end payment reminders.
- The landing page (approved) shows every line except that last one.

**For B24**
- "Answer now" is always there. When nothing is waiting, it needs a short reply; B24's plan already has one.
- STOP and START are ordinary typed words, so the bot must catch them before it tries to read them as payments.
- An owner with no records that week gets no message (B24's plan, D2).

**For Luganda (F13):** a native speaker writes these; don't translate word by word. Allow 40% more room. Buttons stay within 20 characters.
