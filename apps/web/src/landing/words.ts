/**
 * Every sentence on the landing page, as approved in design/d6/landing-copy.md. e2e/landing.spec.ts
 * compares the two, so change them together. The figures come from sample.ts.
 */
export const words = {
  title: "Kitabo: know your real profit",
  description: "Send your statements, receipts and voice notes on WhatsApp. Kitabo keeps your shop’s books and shows the proof behind every number.",

  brand: "Kitabo",
  places: "On this page",
  how: "How it works",
  proof: "Proof",
  questions: "Questions",
  signIn: "Sign in",
  create: "Create your account",

  hero: {
    title: "Know your real profit",
    lead: "Kitabo keeps your shop’s books on WhatsApp. Send your Mobile Money statements, receipts and voice notes, and it tells you what you really earned.",
    more: "See how it works",
  },

  problem: {
    title: "Money moves all day. What stays?",
    lead: "You know what you sold today. What you earned is harder to say.",
    list: [
      { title: "Your money is in too many places", text: "Some on MTN, some on Airtel, some in the cash box. None of them shows you the whole week." },
      { title: "The book waits until evening", text: "Customers come first, so sales and costs get written down late, or not at all." },
      { title: "A lender asks for your records", text: "Old messages and loose receipts are hard to show to a bank or a SACCO." },
    ],
  },

  send: {
    title: "Send it on WhatsApp",
    lead: "You already have the records. Kitabo turns them into books.",
    statement: { title: "Your statement", text: "Send your MTN or Airtel statement. Kitabo reads every payment and checks them against the balances." },
    receipt: { title: "A photo of a receipt", text: "Kitabo reads what you paid and who you paid, and keeps the photo as the proof." },
    voice: { title: "A voice note", text: "Say it in Luganda or English. Kitabo writes down what it heard and asks you before it counts." },
  },

  earned: {
    title: "See what you really earned",
    lead: "Each week, one message tells you what came in, what went out and what you earned. If Kitabo isn’t sure about a payment, it asks you. It doesn’t guess.",
    caption: "Figures from a sample shop.",
  },

  /** The bot's own message (D7), and the frame WhatsApp draws round it. */
  chat: {
    kind: "Business account",
    week: (range: string) => `Your week, ${range}`,
    earned: (amount: string) => `You earned ${amount}`,
    moneyIn: (amount: string) => `Money in: ${amount}`,
    moneyOut: (amount: string) => `Money out: ${amount}`,
    waiting: (count: number, amount: string) => `${count} items still need your answer (${amount})`,
  },

  opens: {
    title: "Every number opens to its proof",
    lead: "Tap an amount to see the statement line or receipt it came from.",
    unbalanced: "If a statement doesn’t add up, Kitabo puts all its payments aside and asks you for the file again.",
    fromStatement: (source: string) => `From your ${source}`,
    balance: (amount: string) => `Balance after: ${amount}`,
    checked: "What Kitabo checked",
  },

  steps: {
    title: "How it works",
    lead: "Follow one shop for a week, from Monday’s first sale to the message that shows what it earned.",
    list: [
      { title: "Create your account", text: "On the web, with your email or with Google." },
      { title: "Connect your WhatsApp", text: "Send the code the page shows you, then say yes when Kitabo asks." },
      { title: "Send your first statement", text: "Kitabo reads it and tells you what it found." },
    ],
  },

  ready: {
    title: "Ready when someone asks",
    lender: { title: "When a lender asks", text: "Share your books with a bank or a SACCO by link. It stops on the day you choose, or sooner if you say so. You see each time it was opened." },
    tax: { title: "When tax time comes", text: "See about how much tax you might owe this year, how Kitabo worked it out, and the date of the rules it used." },
  },

  answers: [
    { title: "Do I need to install anything?", text: "No. You send things on WhatsApp and see your books in your phone’s browser." },
    { title: "What can I send?", text: "MTN and Airtel statements as PDFs, Mobile Money SMS, receipt photos, and voice notes under 2 minutes." },
    { title: "What about cash sales?", text: "Tell Kitabo in a voice note or a short message. It can only count what you send, so your profit is right only when your cash is in too." },
    { title: "What if Kitabo gets something wrong?", text: "It asks you when it isn’t sure, and leaves that payment out of your totals until you answer. You can change any payment’s category." },
    { title: "My statement has a password. Is that a problem?", text: "No. Kitabo asks for it on WhatsApp, uses it once to open the file, and never keeps it." },
    { title: "Does Kitabo need my Mobile Money PIN?", text: "No. Never send your PIN to anyone, including Kitabo. Kitabo reads the files you send. It can’t move your money." },
    { title: "Who can see my books?", text: "You, and the people you add. Staff don’t see your profit. A lender sees only the loan pack you share. If Kitabo’s team opens your files, you see when and why." },
    { title: "Does AI read what I send?", text: "Yes. An AI service pulls out the figures, and Kitabo’s own checks decide whether to trust them." },
    { title: "Can I delete everything?", text: "Yes, in Settings. You have 3 days to change your mind, and it’s done within 7. Records of what you paid Kitabo and a short note of the request stay, and backup copies clear later." },
    { title: "What does it cost?", text: "You see the price before you pay." },
  ],

  close: {
    title: "Start with one statement",
    lead: "Create your account, connect your WhatsApp, and send your first statement.",
  },

  footer: {
    about: "Books for your shop",
    lead: "Send it on WhatsApp. See what you really earned, with the proof behind every number.",
    explore: "Explore",
    send: "What you can send",
    account: "Your account",
    forgot: "Reset your password",
    legal: "Legal",
    terms: "Terms",
    privacy: "Privacy",
    contact: "Contact",
    /** A stand-in until Kitabo has an address: mail to .example reaches nobody (V262). NEXT_PUBLIC_SUPPORT_EMAIL replaces it. */
    demoEmail: "hello@kitabo.example",
    place: "Kampala, Uganda",
    rights: "© 2026 Kitabo",
    estimate: "Tax figures are estimates, not tax advice.",
    top: "Back to top",
  },
} as const;
