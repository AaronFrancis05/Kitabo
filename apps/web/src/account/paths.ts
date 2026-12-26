import type { Role, ShellPaths } from "../ui/places.ts";

/** Where the places and the shop menu lead. */
export const places = {
  home: "/home",
  transactions: "/transactions",
  help: "/help",
  reports: "/reports",
  team: "/team",
  billing: "/billing",
  settings: "/settings",
} as const satisfies ShellPaths;

/** Every address of ours. The bot's replies link to signIn and signUp. */
export const paths = {
  signIn: "/signin",
  signUp: "/signup",
  checkEmail: "/check-email",
  reset: "/reset",
  newPassword: "/new-password",
  setup: "/setup",
  connect: "/connect",
  ...places,
  google: "/auth/google",
  /** Where Supabase sends people back, with what they came from after it: /auth/callback/google. */
  callback: "/auth/callback",
  connectStatus: "/connect/status",
} as const;

/** Where a person may be sent back to after signing in. Only whole addresses from this list (D14). */
const RETURN_TO = [paths.setup, paths.connect, ...Object.values(places)] as const;
export type ReturnTo = (typeof RETURN_TO)[number];

export const returnTo = (next: unknown): ReturnTo | undefined => RETURN_TO.find((p) => p === next);
export const signInThen = (next: ReturnTo) => `${paths.signIn}?next=${encodeURIComponent(next)}`;
/** For something that needs a fresh sign-in: the form shows even to someone who is signed in. */
export const signInAgain = (next: ReturnTo) => `${signInThen(next)}&again=1`;

/** The API links a number to an owner or to staff (ADR-0023). */
export const mayConnect = (role: Role) => role !== "accountant";

export const CAME_FROM = ["signup", "reset", "google"] as const;
export type CameFrom = (typeof CAME_FROM)[number];
