import { BalancesMatchIcon, ClockIcon, ReviewIcon, WarningCircleIcon, WifiSlashIcon } from "@kitabo/icons";
import { signals } from "@kitabo/tokens";

export type State = keyof typeof signals;

/** A state always has its word and its icon; colour is never the only sign (DESIGN.md). */
export const stateLook = {
  match: { label: signals.match.label, Icon: BalancesMatchIcon },
  review: { label: signals.review.label, Icon: ReviewIcon },
  error: { label: signals.error.label, Icon: WarningCircleIcon },
  offline: { label: signals.offline.label, Icon: WifiSlashIcon },
  waiting: { label: signals.waiting.label, Icon: ClockIcon },
} satisfies Record<State, unknown>;
