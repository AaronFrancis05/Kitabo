/** What the account pages say, in one place for F13 to translate. The bot's own sentences stay as the bot says them. */
export const words = {
  or: "or use your email",
  email: "Email",
  emailExample: "name@example.com",
  password: "Password",
  yourPassword: "Your password",
  showPassword: "Show password",
  needsScript: "To sign in with a password, turn on JavaScript in your browser. Continue with Google works without it.",

  signIn: "Sign in",
  signingIn: "Signing in…",
  signInTitle: "Sign in to Kitabo",
  forgot: "I forgot my password",
  newHere: "New to Kitabo?",
  create: "Create your account",
  creating: "Creating your account…",
  createLead: "Send your statements and voice notes on WhatsApp. Kitabo keeps the books.",
  choosePassword: "Choose a password",
  passwordRule: "8 or more characters, with a small letter, a capital letter, a number and a symbol",
  haveAccount: "Already have an account?",

  checkEmail: "Check your email",
  sendAgain: "Send the link again",
  sending: "Sending…",
  sentAgain: "Sent. Look for the newest email: only its link works.",
  otherEmail: "Use another email",

  errors: {
    email: "Enter your email, like name@example.com",
    noPassword: "Enter your password",
    weak: "Use 8 or more characters, with a small letter, a capital letter, a number and a symbol",
    longPassword: "Use 72 characters or fewer",
    noMail: "We can’t send an email right now. Try again in an hour, or continue with Google.",
    waitAMinute: "Wait a minute before you ask for another link.",
    wrong: "That email or password isn’t right. Try again, or reset your password.",
    tooMany: "Too many tries from this connection. Wait 5 minutes, then try again.",
    offline: "Kitabo can’t be reached. Check your connection, then try again.",
    busy: "Kitabo can’t do that right now. Try again in a minute.",
  },

  /** Shown on Sign in, by its `note`. */
  notes: {
    confirmed: "Your email is confirmed. Sign in to go on.",
    "old-link": "That link has been used, or is too old. Sign in, or ask for a new one.",
    google: "Google didn’t sign you in. Try again, or use your email.",
    busy: "Kitabo can’t sign you in right now. Try again in a minute.",
  },
} as const;

export type SignInNote = keyof typeof words.notes;
