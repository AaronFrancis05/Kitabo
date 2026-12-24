# Accessibility spec: what the code must do

> From the D-review (s118). Figma can't prove any of this, so each line is a test for the F feature named. None has passed yet. Criteria: WCAG 2.2, facts V146 and V147. The faults to fix in the design are in [report.md](report.md).

## Every screen (F01, F02)
1. **Title and landmarks.** Each page and each setup step has its own page title, one `h1`, and `header`, `nav` and `main`. The landing page also has `footer`. (2.4.2, 1.3.1)
2. **Keyboard.** Tab reaches every control in the order it is seen, and the focus ring always shows. (2.1.1, 2.4.3, 2.4.7)
3. **Focus is never hidden.** A focused row scrolls clear of the app bar and the bottom bar. (2.4.11)
4. **Sheets, dialogs and menus.** Focus moves to the title when one opens and stays inside it. Escape and Close shut it, and focus returns to what opened it. If that row has gone, focus goes to the next row, or to the page title.
5. **Announced once, without moving focus:** loading, saved, offline, back online. An error that replaces a block is announced as an alert. (4.1.3)
6. **Forms.** A failed send moves focus to the first wrong field. The error sentence is tied to its field and says what to do. (3.3.1, 3.3.2)
7. **Money read aloud.** 251 amounts use a hyphen as the minus sign, and some screen readers skip it. Say "money out" or "minus" in the accessible text, and "Uganda shillings" once.
8. **Size.** No sideways scrolling at 320 px, except the row of filter chips. At 200% text on Android and iOS, no amount is cut and names show in full, laid out as in [Home / P Large text](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=209-17325). Repeat with wider text spacing. (1.4.10, 1.4.4, 1.4.12)
9. **Language.** Pages and messages in Luganda are marked `lg`. (3.1.1, 3.1.2)
10. **Reduced motion.** Every change in the Motion table has its still version (ADR-0025).

## Error sentences
Shown under the field, with the icon. Only the first two are drawn ([Set up your shop](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=205-42)); Sign in has its own frame. The rest are new wording for F04, F11, F12 and F15.

| Form | Field | Sentence |
|---|---|---|
| Set up your shop | Shop name | "Enter your shop’s name" |
| Set up your shop | Consent | "Tick this box to go on" |
| Create account, Reset password | Email, empty or wrong shape | "Enter your email, like name@example.com" |
| Create account, New password | Password | "Use 8 or more characters, with a small letter, a capital letter, a number and a symbol" |
| Make a loan pack | Who is it for? | "Enter the lender’s name" |
| Make a loan pack | Their email, wrong shape | "Check this email, or leave it empty" |
| Make a loan pack | Consent | "Tick this box to share your books" |
| Invite | Their name | "Enter their name" |
| Invite | Their email | "Enter their email, like name@example.com" |
| Invite | What can they do? | "Choose what they can do" |
| Admin | Authenticator code | "That code didn’t work. Enter the newest one from your app" |
| Admin | Reason | "Say why you need these documents" |

No sentence may show whether an account exists (Q52).

## Names for controls that show only an icon or a number
| Control | Name | Feature |
|---|---|---|
| Back | "Back to Reports" (the page it goes to) | F02 |
| Shop name in the bar | "Sample Shop, shop menu", with open or closed | F02 |
| Needs your help, with its count | "Needs your help, 3 items" | F02 |
| Show password | "Show password", with on or off | F04 |
| Search, More filters, Clear, Calendar | Those words, plus the field for Clear and Calendar | F06 |
| Close on a sheet | "Close" | F02 |
| Month arrows | "Previous month, November" and "Next month", with unavailable | F09 |
| Arrow at the end of a row | None: it is decoration, and the row itself is the link | F02 |
| Source icon on a payment row | "From your MTN statement", "From a voice note", "From a receipt photo", "From a text" | F06 |
| Chip | Its word, with selected or not. Unsure: "Suggested: Stock" | F06, F08 |

## By feature
| Feature | What to test |
|---|---|
| F03 Landing | "Pause video" works by keyboard, and the video doesn't start with reduced motion. The film has captions. Words over the real photos keep 4.5:1. The proof scene isn't needed to understand the page |
| F04 Sign-in and setup | Password managers and paste work. The wrong-password message is announced and names both fields. The consent box is never ticked in advance, and missing it gives an error. The connect code is plain text, not a heading, and is read letter by letter. Its end after 10 minutes is announced, with a new one a tap away (2.2.1). "Connected" is announced when it happens |
| F05 Home | A hidden `h1`, because the page has no visible title. Each main figure is read with its label and period |
| F06 Transactions | Day headers are headings. A row is one link: who, amount, category, wallet, state. The number of results is announced after filtering |
| F07 Proof | The sheet has its own address and title. The matched line is named in words ("Page 2, line 8"), not only by the band. "Technical details" says open or closed. It works with the animation off. A receipt photo has alternative text with its total |
| F08 Needs your help | Each card's three buttons form a group named by the question, so "Yes" isn't heard three times with no meaning. After an answer, "Saved" is announced, Undo can be reached, and focus goes to the next card |
| F09 Reports | The chart's numbers are in a table, behind "See the numbers". Columns can be reached with the arrow keys, and Escape closes the tooltip. Changing the period announces the new one |
| F10 Tax | "Estimate, not tax advice" is read together with each tax figure |
| F11 Loan pack | "Copied" is announced. "Kitabo shows it only this once" is read before the link. Stop sharing asks first, and the safe button has focus |
| F12 Team | Remove names the person: "Remove Ssali Brian" |
| F13 Settings | Changing the language changes the page's language mark. Delete pages read the dates and what goes before the button |
| F14 Billing | Checking a payment is announced once, not on every check |
| F15 Admin | The six-digit code is one input that accepts paste. The shop list is a real table with headers |
| F16 Lender page | Months are a real table with headers, on phone too. The proof split and the missing statement are read before the PDF button |

## By hand, before launch
- TalkBack on a cheap Android phone and VoiceOver on an iPhone: sign up, answer three questions, open a proof, share a loan pack.
- The same tasks with a keyboard only, on a laptop.
- Home and Transactions outdoors, in full sun, on a cheap phone.
