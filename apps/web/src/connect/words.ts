export const words = {
  connect: "Connect your WhatsApp",
  sendCode: "Send this code to Kitabo from your phone. When you open WhatsApp, the message is already written.",
  copyCode: "Copy code",
  copied: "Code copied",
  expiresIn: (minutes: number) => (minutes <= 1 ? "Expires in less than a minute" : `Expires in ${minutes} min`),
  scan: "On a computer? Scan this with your phone. WhatsApp opens with the message written.",
  orSend: "Or send the code to",
  qr: "QR code. It opens WhatsApp with your code written.",
  open: "Open WhatsApp",
  newCode: "Get a new code",
  gettingCode: "Getting a code…",
  yourNewCode: (letters: string) => `Your new code is ${letters}`,
  checkAgain: "Check again",

  start: "Get a code, then send it to Kitabo from your phone. The code works for 10 minutes.",
  getCode: "Get a code",

  sayYes: "Say yes on your phone",
  tapYes: "Kitabo has sent you this question in WhatsApp. Tap Yes, connect.",
  /** As the bot asks it (apps/api, connect/code.ts). */
  question: (email: string, shop: string) => `Connect this WhatsApp to the Kitabo account ${email} (shop: ${shop})? Only say yes if this is your own account.`,

  ready: "You’re ready to start",
  sendFirst: "Connected. Send a statement or a voice note.", // receipts from B14 (F04 D5.2)

  declined: "OK, not connected",
  tappedNo: "You tapped No in WhatsApp, so nothing is linked.",

  expired: "This code has expired",
  tenMinutes: "A code works for 10 minutes. Get a new one and send it from your phone.",

  later: "Do this later",
  goHome: "Go to Home",
  goTransactions: "Go to Transactions",

  againTitle: "Sign in again to connect",
  againText: "You last signed in more than 15 minutes ago. Kitabo asks again before it connects a WhatsApp number.",
  again: "Sign in again",
  notNow: "Not now",

  tooMany: "Too many codes. Try again in 15 minutes.",
} as const;
