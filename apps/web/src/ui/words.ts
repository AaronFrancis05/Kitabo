/**
 * The words that are built into parts, in one place for F13 to translate. All other text is passed in.
 * State words ("Needs your help") come from @kitabo/tokens, because Figma holds them.
 */
export const words = {
  close: "Close",
  backTo: (page: string) => `Back to ${page}`,
  tryAgain: "Try again",
  somethingWrong: "Something went wrong",
  ourFault: "This is our fault, not yours. Your records are safe.",
  notFound: "We can’t find this page",
  notFoundNext: "It may have moved, or the link may be old.",
  goHome: "Go to Kitabo",
  loading: "Loading",
  newTab: "(opens in a new tab)",
  suggested: "Suggested:",
  skipToContent: "Skip to content",

  noAmount: "No amount",
  minus: "minus",
  plus: "plus",
  estimate: "Estimate, not tax advice",
  more: (period: string) => `more than ${period}`,
  less: (period: string) => `less than ${period}`,
  same: (period: string) => `Same as ${period}`,

  transfer: "Between my accounts",
  charge: "Charge",
  columns: { date: "Date", who: "Who", category: "Category", account: "Account", amount: "Amount" },

  recordsSafe: "Your records are safe. Check your connection, then try again.",
  lastLoaded: (time: string) => `Last loaded at ${time}`,
  showingSaved: (time: string) => `Showing what was saved at ${time}.`,
  offlineNothingSaved: "Check your connection.",
  backOnline: "Back online",

  places: "Places",
  home: "Home",
  transactions: "Transactions",
  help: "Needs your help",
  reports: "Reports",
  items: (n: number) => (n === 1 ? "1 item" : `${n} items`),

  shopMenu: "shop menu",
  team: "Team",
  teamDetail: "Who can see your books",
  billing: "Billing",
  billingDetail: "Until when Kitabo is on",
  settings: "Settings",
  settingsDetailOwner: "Shop, WhatsApp, language, your data",
  settingsDetailMember: "WhatsApp, language, your account",
  getHelp: "Get help",
  getHelpDetail: "Write to us by email",
  signOut: "Sign out",
} as const;
