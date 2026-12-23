# Landing page, version 2: copy and shot list

Status: **draft, waiting for the user** (s115). Drawn in Figma beside version 1: page `16 Landing`, section [Landing v2](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-761). If it is approved it replaces [landing-copy.md](landing-copy.md), and `check-figures.mjs` moves to it.
Why: the user found version 1 "very bad": it opened on the weekly message instead of saying what Kitabo does. They asked for a welcome over a background video or image, the problems Kitabo solves, and places for pictures and film with a description.

## Order and words
Hidden notes in the picture places are for whoever shoots them; they never show on the live page.

1. **Know your real profit** (over a full-screen video) · Kitabo keeps your shop’s books on WhatsApp. Send your Mobile Money statements, receipts and voice notes, and it tells you what you really earned. · [Create your account] · See how it works · Pause video (desktop)
2. **Money moves all day. What stays?** · You know what you sold today. What you earned is harder to say.
   - Your money is in too many places: Some on MTN, some on Airtel, some in the cash box. None of them shows you the whole week.
   - The book waits until evening: Customers come first, so sales and costs get written down late, or not at all.
   - A lender asks for your records: Old messages and loose receipts are hard to show to a bank or a SACCO.
3. **Send it on WhatsApp** · You already have the records. Kitabo turns them into books.
   - Your statement: Send your MTN or Airtel statement. Kitabo reads every payment and checks them against the balances.
   - A photo of a receipt: Kitabo reads what you paid and who you paid, and keeps the photo as the proof.
   - A voice note: Say it in Luganda or English. Kitabo writes down what it heard and asks you before it counts.
4. **See what you really earned** · Each week, one message tells you what came in, what went out and what you earned. If Kitabo isn’t sure about a payment, it asks you. It doesn’t guess. · the weekly message · Figures from a sample shop.
5. **Every number opens to its proof** · Tap an amount to see the statement line or receipt it came from. · one payment and its proof (the page's one animated scene, ADR-0025) · If a statement doesn’t add up, Kitabo puts all its payments aside and asks you for the file again.
6. **How it works** · Follow one shop for a week, from Monday’s first sale to the message that shows what it earned. · [Play the film]
   - Create your account: On the web, with your email or with Google.
   - Connect your WhatsApp: Send the code the page shows you, then say yes when Kitabo asks.
   - Send your first statement: Kitabo reads it and tells you what it found.
7. **Ready when someone asks**
   - When a lender asks: Share your books with a bank or a SACCO by link. It stops on the day you choose, or sooner if you say so. You see each time it was opened.
   - When tax time comes: See about how much tax you might owe this year, how Kitabo worked it out, and the date of the rules it used. · Estimate, not tax advice
8. **Questions**: the ten answers of version 1, unchanged.
9. **Start with one statement** (over a photo) · Create your account, connect your WhatsApp, and send your first statement. · [Create your account]

The three problems are everyday situations, not research results, so the page gives no numbers for them. Check them with real shop owners.

## Shot list
Sizes are the frame on the 1440 page. Shoot at twice that size.

| Where | What | Size | Shows |
|---|---|---|---|
| 1 | Background video, 10 to 15 s, silent, loops | 1440 × 820 | A Kampala shop on a busy morning: the shutter goes up, a customer pays by phone, the owner serves the next one. Lower left dark and calm |
| 1, phone | One still from it | 390 × 780 | The owner behind the counter, facing us. Lower half dark and calm |
| 2 | Photo | 800 × 600 | Closing time: phone, cash box, a pile of receipts |
| 3 | Screen recording | 544 × 400 | A statement goes into the Kitabo chat and the reply comes back |
| 3 | Photo | 416 × 400 | A receipt seen through the phone camera |
| 3 | Photo | 288 × 400 | The owner talks into the phone while serving |
| 4 | Photo | 672 × 820 | The same owner on Monday morning, reading the message |
| 6 | Film, about 1 minute, with captions | 1312 × 660 | A sale, a statement sent, one question answered, the weekly message, a number opened to its proof |
| 7 | Photo | 752 × 480 | The owner and a loan officer |
| 7 | Photo | 528 × 480 | The owner at home in the evening, papers put away |
| 9 | Photo | 1440 × 640 | The shutter comes down, the owner locks up |

- One real shop and one real owner in every shot, with written consent. Never AI-generated people (PRODUCT.md). No real customer's number, name or message in a recording.
- Each file goes into `assets/images/manifest.json` with its source, licence and photographer.

## For the browser (F03)
- Phones get the still, not the video: Lighthouse mobile 90 on 3G, and the owner pays for the data. The video also stays off with reduced motion or data saving.
- A video that plays by itself for more than 5 seconds needs a visible pause (WCAG 2.2.2): "Pause video".
- White words on a picture must still reach 4.5:1 over the real footage. The drawing only proves it on the plain dark ground, so measure again with the real files, and add a neutral dark layer if needed.
- The launch conditions in landing-copy.md still apply (weekly message, receipts, voice notes, MTN statements, loan pack, tax rates).
