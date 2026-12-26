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

  resetTitle: "Reset your password",
  resetLead: "If this email has an account, Kitabo sends it a link. The link works for 1 hour.",
  sendLink: "Send me a link",
  backToSignIn: "Back to sign in",
  newPasswordTitle: "Choose a new password",
  newPassword: "New password",
  saveNewPassword: "Save my new password",
  saving: "Saving…",

  setupTitle: "Set up your shop",
  shopName: "Shop name",
  shopExample: "For example, Sample Shop",
  shopHint: "This name goes on your reports",
  wallets: "What does your shop use besides cash?",
  bank: "Bank",
  consent: "I agree to the terms and the privacy notice. Kitabo may use AI to read what I send, and may message me on WhatsApp.",
  readTerms: "Read the terms",
  readPrivacy: "Read the privacy notice",
  setUp: "Set up my shop",
  settingUp: "Setting up your shop…",
  signOut: "Sign out",

  unreachable: "Kitabo can’t be reached",
  unreachableNext: "You are still signed in. Check your connection, then try again.",

  errors: {
    email: "Enter your email, like name@example.com",
    noPassword: "Enter your password",
    weak: "Use 8 or more characters, with a small letter, a capital letter, a number and a symbol",
    longPassword: "Use 72 characters or fewer",
    samePassword: "That is your old password. Choose a new one.",
    shop: "Enter your shop’s name",
    shopName: "Use 80 letters or fewer, and no web address",
    consent: "Tick this box to go on",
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

  /** The same, on Reset. */
  resetNotes: {
    "old-link": "That link has been used, or is too old. Ask for a new one here.",
    "other-browser": "Open the link on the phone and browser where you asked for it, or ask for a new one here.",
  },
} as const;

/** Only a note from the list: nothing from the address is shown. */
export const noteFrom = <T extends Record<string, string>>(notes: T, note: unknown): string | undefined => (typeof note === "string" && Object.hasOwn(notes, note) ? notes[note] : undefined);

export type SignInNote = keyof typeof words.notes;
