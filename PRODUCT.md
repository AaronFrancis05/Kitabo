# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- **Primary: the shop owner, on their phone.** An owner-run shop in Kampala (retail, a kiosk, a small wholesaler). The owner already runs the business through MTN and Airtel Mobile Money, cash and WhatsApp. They sign up once on the web, set up the shop and connect their WhatsApp. After that, they open the web app (often from a link Kitabo sends in WhatsApp), usually on a mid- or low-end Android phone over mobile data. They use it to check what they earned, answer the items Kitabo is unsure about, and share a loan pack. (Confirmed s89; sign-up on the web from [ADR-0023](docs/adr/0023-web-accounts-connect-whatsapp.md), s97.)
- **Secondary:** staff the owner adds; an accountant who keeps the books for the shop; a SACCO or bank loan officer who opens a shared loan pack (roles `owner`, `staff`, `accountant`, ADR-0004). A lender is never a member: they see only the share page, never the dashboard (ADR-0026).
- **Operator:** a Kitabo admin (admin pages, TOTP-protected, B28).

## Product Purpose
Kitabo turns what the owner already has (Mobile Money statements, receipt photos, voice notes and texts sent in WhatsApp) into books, a presumptive-tax estimate and a loan-ready pack. Success: the owner knows their real profit each week without typing, and can show a lender records that hold up.

## Positioning
**Real profit, with no typing.** The owner sends what they already have and sees what they actually earned. The loan pack and the tax estimate are the payoff, not the lead (confirmed s89).

What a neighbouring product can't truthfully copy:
1. **Proof behind every number.** Each figure opens to the crop of the receipt or the statement line it came from.
2. **"Balances match your MTN statement."** Statements are reconciled against their own running balance; a statement that doesn't reconcile goes to review whole.
3. **Zero-typing capture** inside WhatsApp, including Luganda voice notes.
4. **Loan packs that expire,** can be revoked, are watermarked and keep an access log.
5. **Tax with records versus without,** with rules dated by when they apply.

## Operating Context
- **The account starts on the web.** The owner signs up with email and password (the email must be confirmed) or with Google. They set up the shop on the web: shop name, wallets and consents. Kitabo never creates an account from WhatsApp.
- **Connect WhatsApp:** the web shows a short code (`XXXX-XXXX`, valid 10 minutes). The owner sends it from their phone, then taps **Yes** on a message naming the masked email and the shop. One number belongs to one person, and it can be disconnected on the web. A number that isn't connected only gets a signup link; nothing it sends is processed, and its records are deleted after 7 days.
- **After that, WhatsApp is the daily channel:** capture, the weekly summary and the 3-button questions about unsure items all happen there. The web app is where the owner looks closer, fixes, shares and manages the account.
- Money is Uganda shillings (UGX, no decimals). Business dates are in Africa/Kampala; the tax year runs 1 July to 30 June.
- Wallets are accounts: MTN, Airtel, cash, bank. A withdrawal or a move between wallets is a transfer, not a cost; only its fee is a cost.
- Items below 80 % confidence go to a "needs your help" queue; confidence comes from checks run in code, not from the model.

## Capabilities and Constraints
- Built and live in preview: WhatsApp webhook, statement/photo/voice/text capture, Airtel PDF parsing with reconciliation, categorising, de-duplication, the review loop with learned rules, voice notes through Sunbird (B18–B22).
- Backend built and live in preview, screens still to come (F04, F13): web accounts (email + password, Google), shop setup on the web, Connect WhatsApp and admin TOTP (B23). It replaces both the WhatsApp onboarding (B19) and the earlier sign-in that started in WhatsApp (ADR-0022).
- Planned: Monday summary, monthly P&L and cash-flow PDF, loan pack with share links, billing, admin, delete my data (B24–B29); the whole web UI (F01–F16, after Gate D2).
- Web constraints: WCAG AA; Lighthouse mobile ≥ 90; at most 20 KB of our own gzipped JS per dashboard route (ADR-0052); every data screen has loading, empty, error and offline states.
- Money is shown with tabular figures and formatted with `Intl.NumberFormat`; sample figures must add up and agree across screens.
- Every tax figure is labelled **"estimate, not tax advice"**.
- The bot does bookkeeping only (Meta policy); WhatsApp replies stay under 600 characters.
- **Undecided:** subscription price and payment rail (Q12); retention period for raw statements (Q16).

## Brand Commitments
- Name: **Kitabo** ("book").
- Voice: plain English, short sentences, the owner's own words ("what you earned", "money in", "money out"), never accounting jargon on first read.
- No emoji as icons; icons come from Kitabo's own icon system (BUILD_PLAN §6 D4).
- Imagery: real product output (WhatsApp chats, report cards, UGX figures that add up) and licensed photos of East African traders in their own shops, each listed in `assets/images/manifest.json`. Never AI-generated people.

## Evidence on Hand
- Research board: FigJam page `00 Research` (31 references, all kept, s87); `design/research/manifest.json`. Captures are git-ignored.
- Real WhatsApp flows running on a test number; real (private) sample statements and SMS used for tests, never for marketing.
- **Absent, must not be invented:** customers, user counts, testimonials, logos of partners or lenders, ratings, press, pricing, savings or loan-approval statistics.

## Product Principles
1. **Show the proof, not a promise.** Every number can be traced to its source in one tap.
2. **The owner never types what they already have.** After a one-time sign-up and setup on the web, capture happens in WhatsApp; the web app is for looking closer, fixing and sharing.
3. **Honest about doubt.** Unsure items are asked about, not guessed; a statement that doesn't reconcile is said so plainly.
4. **The owner controls their data.** Sharing is consented, expiring and revocable; deleting is possible.
5. **Light enough for the phone the owner actually has.**

## Accessibility & Inclusion
- WCAG 2.1 AA as the floor.
- English first with a Luganda option (F13); Luganda copy is reviewed by a native speaker before it ships (confirmed s89).
- Designed for small Android screens, bright light in a shop, and patchy, paid-for mobile data.
- Reading level: plain, short, concrete; numbers carry their meaning in words ("You earned", not "Net").
