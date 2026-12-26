import { cx } from "./cx.ts";
import { type State, stateLook } from "./state.ts";
import styles from "./state-badge.module.css";

/** Takes a state, never a percentage (invariant 7). A confirmed item has no badge. */
export function StateBadge({ state, size = "m" }: { state: State; size?: "m" | "s" }) {
  const { label, Icon } = stateLook[state];
  return (
    <span className={cx(styles.badge, styles[state], size === "s" && styles.small, "type-label-m")}>
      <Icon size={20} />
      {label}
    </span>
  );
}
