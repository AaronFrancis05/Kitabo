# Landing page: copy deck and shot list

Status: **approved by the user** (s115): version 2, on the condition that no part of the page is dark. Version 1 (s110) is deleted; its frames are in the Figma version history and its copy is in git.
Drawn in Figma, page `16 Landing`, section [Landing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-761). `check-figures.mjs` compares the sentences on the frames with this file, so change both together.
For: Kampala shop owners on a phone. The one action: **Create your account**.

**The idea:** say what Kitabo does over a real shop, show the owner's own problems, then show how each one goes away. Pictures carry most of it.
**Light everywhere:** every area of the page is light, and so is every photo and video behind words. Only the button is a deep colour.

## Top bar
Kitabo · How it works · Proof · Questions · Sign in · **[Create your account]**
Phone: Kitabo · Sign in. The button sits under the headline.

## 1. First screen (words over a full-screen video)
**# Know your real profit**

Kitabo keeps your shop’s books on WhatsApp. Send your Mobile Money statements, receipts and voice notes, and it tells you what you really earned.

**[Create your account]** · [See how it works] · Pause video (desktop only)

## 2. The problem
**## Money moves all day. What stays?**

You know what you sold today. What you earned is harder to say.

**### Your money is in too many places**
Some on MTN, some on Airtel, some in the cash box. None of them shows you the whole week.

**### The book waits until evening**
Customers come first, so sales and costs get written down late, or not at all.

**### A lender asks for your records**
Old messages and loose receipts are hard to show to a bank or a SACCO.

The three problems are everyday situations, not research results, so the page gives no numbers for them. Check them with real shop owners.

## 3. What you send
**## Send it on WhatsApp**

You already have the records. Kitabo turns them into books.

**### Your statement**
Send your MTN or Airtel statement. Kitabo reads every payment and checks them against the balances.

**### A photo of a receipt**
Kitabo reads what you paid and who you paid, and keeps the photo as the proof.

**### A voice note**
Say it in Luganda or English. Kitabo writes down what it heard and asks you before it counts.

## 4. What you get
**## See what you really earned**

Each week, one message tells you what came in, what went out and what you earned. If Kitabo isn’t sure about a payment, it asks you. It doesn’t guess.

*Bot message (D7 sets the final words):*
> Your week, 14 Dec to 20 Dec
> You earned UGX 652,000
> Money in: UGX 1,120,500
> Money out: UGX 468,500
> 3 items still need your answer (UGX 143,000)

Caption: Figures from a sample shop.

## 5. Proof (the page's one animated scene, ADR-0025; complete without motion)
**## Every number opens to its proof**

Tap an amount to see the statement line or receipt it came from.

Shown: the payment to Nile Wholesalers, -UGX 190,000, in the books, and its proof from the MTN statement.

If a statement doesn’t add up, Kitabo puts all its payments aside and asks you for the file again.

## 6. How it works
**## How it works**

Follow one shop for a week, from Monday’s first sale to the message that shows what it earned.

**[Play the film]**

**### Create your account**
On the web, with your email or with Google.

**### Connect your WhatsApp**
Send the code the page shows you, then say yes when Kitabo asks.

**### Send your first statement**
Kitabo reads it and tells you what it found.

## 7. When someone asks
**## Ready when someone asks**

**### When a lender asks**
Share your books with a bank or a SACCO by link. It stops on the day you choose, or sooner if you say so. You see each time it was opened.

**### When tax time comes**
See about how much tax you might owe this year, how Kitabo worked it out, and the date of the rules it used.
Label: Estimate, not tax advice

## 8. Questions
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

## 9. Close (words over a photo)
**## Start with one statement**

Create your account, connect your WhatsApp, and send your first statement.

**[Create your account]**

## Footer
**## Books for your shop**

Send it on WhatsApp. See what you really earned, with the proof behind every number.

Explore · What you can send · Proof · How it works · Questions
Your account · Create your account · Sign in · Reset your password
Legal · Terms · Privacy
Contact · hello@kitabo.example · Kampala, Uganda
© 2026 Kitabo · Tax figures are estimates, not tax advice. · Back to top

## Shot list
Each place on the frames has a note that says what to shoot. The notes are for whoever shoots it and never show on the live page; in Figma, "Show brief" on `Media slot` hides them. Sizes are the place on the 1440 page. Shoot at twice that size.

| Section | What | Size | Shows |
|---|---|---|---|
| 1 | Background video, 10 to 15 s, silent, loops | 1440 × 820 | A Kampala shop on a bright, busy morning. The shutter goes up, a customer pays by phone, the owner serves the next one. Keep the lower left light and calm, because the words sit there. |
| 1, phone | One still from the video | 390 × 780 | The owner behind the counter, facing us, in bright daylight. Keep the lower half light and calm for the words. |
| 2 | Photo | 800 × 600 | Late afternoon light. The owner at the counter with a phone, a cash box and a pile of receipts, trying to work out the day. |
| 3 | Screen recording | 544 × 400 | A hand holding a phone. A Mobile Money statement goes into the Kitabo chat, and the reply comes back. |
| 3 | Photo | 416 × 400 | A receipt on the counter, seen through the phone camera, with goods around it. |
| 3 | Photo | 288 × 400 | The owner talks into the phone while serving. |
| 4 | Photo | 672 × 820 | The same owner on Monday morning, reading the message and smiling. Warm daylight, shop open behind. |
| 6 | Film, about 1 minute, with captions | 1312 × 660 | A week in one shop: a sale, a statement sent on WhatsApp, one question answered with a tap, the weekly message, then a number opened to its proof. It plays only when tapped. |
| 7 | Photo | 752 × 480 | The owner across a desk from a loan officer. The officer looks at the shop’s books on a screen. |
| 7 | Photo | 528 × 480 | The owner at a table by a window, calm, phone in hand and papers put away. |
| 9 | Photo | 1440 × 640 | The owner at the shop door in bright daylight, smiling, phone in hand. Keep the lower part light for the words. |

- One real shop and one real owner in every shot, with written consent. Never AI-generated people (PRODUCT.md). No real customer's number, name or message in a recording.
- Each file goes into `assets/images/manifest.json` with its source, licence and photographer.
- **For now (F03, 2026-12-26)** the page shows free Unsplash photos in these places, and no video or film. The people in them don't use Kitabo, so no text may say so. To swap one, see `apps/web/src/landing/pictures.ts`.

## For the browser (F03)
- Title: Kitabo: know your real profit
- Description: Send your statements, receipts and voice notes on WhatsApp. Kitabo keeps your shop’s books and shows the proof behind every number.
- Phones get the still, not the video: Lighthouse mobile 90 on 3G, and the owner pays for the data. The video also stays off with reduced motion or data saving.
- A video that plays by itself for more than 5 seconds needs a visible pause (WCAG 2.2.2): "Pause video".
- Dark words on a picture must still reach 4.5:1 over the real footage. The drawing only proves it on the plain stone ground, so measure again with the real files. If it falls short, use a lighter shot or a light layer, never a dark one.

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
| Tax estimate | the rates checked with URA (Q1) |
| Kitabo's team access log, delete in Settings | B28, B29, F13 |
| Price answer | Q12, Q18 |
| The film and the screen recording | the real product working as shown; no staged replies |
| Footer | the final Terms and Privacy (L4), a domain (Q51), and a real contact address: `hello@kitabo.example` is a stand-in that reaches nobody. Set `NEXT_PUBLIC_SUPPORT_EMAIL` |

## Left out on purpose
Customers, user counts, ratings, partner or lender logos, any price or trial length, “approved by”, and any promise that a loan will be granted. The tax saving (with and without records) is also left out: as an advert it is a savings claim based on rates nobody has checked.
