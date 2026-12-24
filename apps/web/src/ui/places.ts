export type Role = "owner" | "staff" | "accountant";
export type Place = "home" | "transactions" | "help" | "reports";

/** Staff see no profit, report, tax or loan pack (DESIGN.md). The API is what keeps them out; this only hides the way. */
export const placesFor: Record<Role, readonly Place[]> = {
  owner: ["home", "transactions", "help", "reports"],
  staff: ["transactions", "help"],
  accountant: ["home", "transactions", "help", "reports"],
};

/** Where the places and the shop menu lead. */
export type ShellPaths = Record<Place | "team" | "billing" | "settings", string>;
