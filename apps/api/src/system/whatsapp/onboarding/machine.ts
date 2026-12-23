// B23 · What a number may do, read off its link row (flows §8, ADR-0023). Pure. A number is `connected`
// or `unknown`; `confirming` lives on the Connect code row (connect/claim.ts). Only the database's Connect
// functions change the link (invariant 9), so nothing here applies a step: B19's chat setup (consent, shop
// name, wallets) is retired.

/** Every state the link row's check allows. The ones before `first_upload` are B19's; new rows hold `new_number`. */
export const STATES = [
  "new_number",
  "consent_pending",
  "declined",
  "business_name",
  "wallets",
  "wallets_bank",
  "first_upload",
  "active",
] as const;
export type State = (typeof STATES)[number];

/** The link row's fields that decide who is writing. */
export interface LinkView {
  state: State;
  business_id: string | null;
}

export type Sender = { kind: "connected"; businessId: string } | { kind: "unknown" };

const CONNECTED: ReadonlySet<State> = new Set(["first_upload", "active"]);

/** The shop a number's messages go to. No row, a disconnected one, or one left mid-way by B19: unknown. */
export function senderOf(row: LinkView | null): Sender {
  if (row === null || row.business_id === null || !CONNECTED.has(row.state)) return { kind: "unknown" };
  return { kind: "connected", businessId: row.business_id };
}
