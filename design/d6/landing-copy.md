# Landing page: copy deck

Status: **approved by the user** (s110). Drawn in Figma, page `16 Landing` (https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=138-43). `check-figures.mjs` compares every sentence on the frames with this file, so change both together.
For: Kampala shop owners on a phone. The one action: **Create your account**.
Every figure and bot message is copied from `design/d5/strings.json` and `design/d6/strings.json`. Text marked *bot* is WhatsApp text and keeps the bot's own straight apostrophes.

**The idea:** the message Kitabo sends the owner is the page's picture. A number in it can be followed back to the statement line it came from.

## The argument
| # | Claim | Proof on the page | Source |
|---|---|---|---|
| 1 | You see your real profit without typing it in | the weekly WhatsApp message | PRODUCT.md Positioning |
| 2 | You send what you already have; Kitabo asks only when unsure | three short chats | PRODUCT.md Principles 2, 3; ADR-0019; ADR-0023 (web accounts) |
| 3 | Every number has proof | one payment: statement, books, proof | PRODUCT.md Positioning 1, 2; ADR-0025 |
| 4 | The same messages give you more | voice note, cash withdrawal, loan pack, tax estimate | PRODUCT.md Positioning 3–5; ADR-0021, 0026; CLAUDE.md invariant 6 |
| 5 | The awkward questions have straight answers | ten answers | per answer, below |

## Top bar
Kitabo · How it works · Proof · Questions · Sign in · **[Create your account]**
Phone: Kitabo · Sign in. The button sits under the headline.

## 1. First screen
**# Real profit, with no typing**

Send Mobile Money statements, receipt photos and voice notes on WhatsApp. Kitabo does the books and shows the proof behind every number.

**[Create your account]** · See how it works

*Bot message (chosen by the user; D7 sets the final words):*
> Your week, 14 Dec to 20 Dec
> You earned UGX 652,000
> Money in: UGX 1,120,500
> Money out: UGX 468,500
> 3 items still need your answer (UGX 143,000)

Caption: Figures from a sample shop.

## 2. How it works
**## How it works**

**First, connect your WhatsApp.** Create your account on the web, send the code it shows you, and say yes when Kitabo asks.
- Owner: Connect K7QM-4XRD
- *Bot:* Connected. Send a statement, a receipt photo or a voice note.

**Then send your statement.** Kitabo reads every payment and checks them against the balances.
- Owner: MTN statement.pdf (PDF, 2 pages)
- *Bot:*
> I read 1 upload and found 27 payments.
> Your statement balances: the opening and closing balances match the payments.
> 1 payment needs your answer before it goes in your books.

**Answer only what Kitabo isn’t sure about.** One tap is enough.
- *Bot:*
> 18 Dec 2026: you received UGX 80,000 from 2567XXXXX418.
> I think it's a sale (Sales). Is that right?
- Buttons: Yes / No, change / Not mine
- Owner: Yes
- *Bot:* Got it: a sale.

## 3. Proof (the page's one animated scene; complete without motion)
**## Every number opens to its proof**

Tap an amount to see the statement line or receipt it came from.

| State | What it shows |
|---|---|
| On your statement | 19 Dec · Nile Wholesalers · -UGX 190,000, between its two real neighbours |
| In your books | Nile Wholesalers · Stock · MTN · Sat 19 Dec, 10:55 · -UGX 190,000 |
| Its proof | MTN statement, Page 2, line 8 · Balance after: UGX 312,750 · Matches your statement balance · Has its own transaction ID · Same category as the last 2 times |

If a statement doesn’t add up, Kitabo puts all its payments aside and asks you for the file again.

## 4. What else you get
**## What else you get**

**### Speak it in Luganda or English**
Record a cash sale or a cost as a voice note. Kitabo writes down what it heard and asks you before it counts.
Shown: a voice note, then *bot:*
> 20 Dec 2026: you paid UGX 18,000 to Milk for the shop.
> I think it's an expense (Stock). Is that right?

**### Moving money isn’t spending**
Take out cash or move money between your wallets, and Kitabo doesn’t count it as a cost. Only the charge is.
Shown: MTN to Cash, UGX 200,000 · Charge -UGX 3,500

**### Show a lender, on your terms**
Share your books with a bank or a SACCO by link. It stops on the day you choose, or sooner if you say so. You see each time it was opened.
Shown: Sample SACCO · 1 Jul to 20 Dec · Works until 4 Jan 2027

**### A tax estimate, with its rules**
See about how much tax you might owe this year, how Kitabo worked it out, and the date of the rules it used.
Shown: With your records, you might owe about UGX 295,271 · Estimate, not tax advice · Kitabo hasn’t checked these rates with URA yet.

## 5. Questions
**## Questions**

1. **Do I need to install anything?** No. You send things on WhatsApp and see your books in your phone’s browser. *(PRODUCT.md Operating Context)*
2. **What can I send?** MTN and Airtel statements as PDFs, Mobile Money SMS, receipt photos, and voice notes under 2 minutes. *(PRODUCT.md Capabilities; bot upload replies)*
3. **What about cash sales?** Tell Kitabo in a voice note or a short message. It can only count what you send, so your profit is right only when your cash is in too. *(ADR-0021; Q62)*
4. **What if Kitabo gets something wrong?** It asks you when it isn’t sure, and leaves that payment out of your totals until you answer. You can change any payment’s category. *(PRODUCT.md Principle 3; ADR-0019)*
5. **My statement has a password. Is that a problem?** No. Kitabo asks for it on WhatsApp, uses it once to open the file, and never keeps it. *(bot password reply)*
6. **Does Kitabo need my Mobile Money PIN?** No. Never send your PIN to anyone, including Kitabo. Kitabo reads the files you send. It can’t move your money. *(threat-model.md: no access to provider accounts)*
7. **Who can see my books?** You, and the people you add. Staff don’t see your profit. A lender sees only the loan pack you share. If Kitabo’s team opens your files, you see when and why. *(ADR-0004, ADR-0026, SEC-42)*
8. **Does AI read what I send?** Yes. An AI service pulls out the figures, and Kitabo’s own checks decide whether to trust them. *(ADR-0010; privacy notice §4)*
9. **Can I delete everything?** Yes, in Settings. You have 3 days to change your mind, and it’s done within 7. Records of what you paid Kitabo and a short note of the request stay, and backup copies clear later. *(ADR-0027, SEC-31)*
10. **What does it cost?** You see the price before you pay. *(Billing screen; price undecided, Q12, Q18)*

## 6. Close
Create your account, connect your WhatsApp, and send your first statement.
**[Create your account]**

## Footer
Books for your shop · Terms · Privacy · Sign in · © 2026 Kitabo

## For the browser (F03)
- Title: Kitabo: real profit, with no typing
- Description: Send your statements, receipts and voice notes on WhatsApp. Kitabo keeps your shop’s books and shows the proof behind every number.

## Headline fit
Real Literata in headless Chrome, s110. `Display L` 48 and `Heading L` 28 at 328 px (a 360 px phone, 16 px margins).

| Heading | Style | Lines at 360 |
|---|---|---|
| Real profit, with no typing | Display L (Display XL on desktop) | 2 |
| Every number opens to its proof | Heading L | 2 |
| How it works / What else you get / Questions | Heading L | 1 |
| The four small headings in section 4 | Heading S, 250 px column | 2 or fewer |

The tile’s headline, “Your real profit, without typing”, takes 3 lines at 360, so it isn’t used.

## Must be true before launch (L5)
The page describes the finished product. Each line below isn't true for real customers yet. Drop or change the claim if its feature isn't live.

| Claim | Waits for |
|---|---|
| The weekly WhatsApp message | B24; D7 sets its final words |
| Receipt photos are read | B14 (today the bot says “Reading receipts is coming soon”) |
| MTN statements | real MTN samples (Q10) |
| Voice notes | Sunbird's written terms (Q19); Preview only today |
| Seeing books, proof and staff limits on the web | F04–F13 |
| Loan pack link | B26, F11, F16 |
| Tax figure | the rates checked with URA (Q1); then the “hasn’t checked” line goes too |
| Kitabo's team access log, delete in Settings | B28, B29, F13 |
| Price answer | Q12, Q18 |
| Footer | the final Terms and Privacy (L4), a contact address, a domain (Q51) |

## Photo shortlist (s110)
Searched Openverse for Kampala and Ugandan shops and traders; Wikimedia's own search was busy. Judged by title, date and licence only, none opened. **No photo is used,** and there is no empty slot.

| Candidate | Licence | Why not |
|---|---|---|
| "Musoke Deo MDK-MUSO, a variety of cereals…" (Wikimedia Commons 101386174) | CC BY-SA 4.0 | another company's packaged goods |
| Three men in front of a bicycle shop, and a man in front of a row of shops, Kampala, 1961 (86463592, 86463413) | CC BY-SA 4.0 | from 1961, so not today's trader |
| "Mobile duka" (Flickr 3934373528) | CC BY 2.0 | 1024 px wide; nothing in the record says Kampala |

A real shop owner photographed with written consent would be better than any of these.

## Left out on purpose
Customers, user counts, ratings, partner or lender logos, any price or trial length, “approved by”, and any promise that a loan will be granted. The tax saving (with and without records) is also left out: as an advert it is a savings claim based on rates nobody has checked.
