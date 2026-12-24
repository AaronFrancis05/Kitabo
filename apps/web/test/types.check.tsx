import type { Stat } from "../src/ui/figures.tsx";
import { IconButton } from "../src/ui/icon-button.tsx";
import { StateBadge } from "../src/ui/state-badge.tsx";
import { ErrorPanel } from "../src/ui/states.tsx";
import { TransactionRow } from "../src/ui/transaction-list.tsx";

// What must not compile (F02 "Rules a type can hold"). `pnpm typecheck` is the check: it fails when
// one of these lines becomes allowed. Nothing here runs.
const amount = { minor: "295271", currency: "UGX" };
const row = { href: "/", who: "MTN to Cash", date: "17 Dec", account: "MTN, Cash", amount };

export const tax: Stat[] = [
  { kind: "tax", label: "Tax for 2026/27", value: amount },
  // @ts-expect-error a tax figure always shows its estimate label, so nothing may take its place
  { kind: "tax", label: "Tax for 2026/27", value: amount, change: { direction: "same", than: "last year", more: "neutral" } },
];

export const Wrong = () => (
  <>
    {/* @ts-expect-error a button with only an icon needs a name */}
    <IconButton icon={null} />
    {/* @ts-expect-error a badge takes a state, never a percentage (invariant 7) */}
    <StateBadge state="87%" />
    {/* @ts-expect-error an error says what failed */}
    <ErrorPanel retry="/" />
    <TransactionRow kind="transfer" {...row} charge={amount} />
    {/* @ts-expect-error a transfer is neither money in nor out (invariant 6) */}
    <TransactionRow kind="transfer" {...row} flow="out" />
  </>
);
