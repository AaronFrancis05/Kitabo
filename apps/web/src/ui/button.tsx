import { CircleNotchIcon } from "@kitabo/icons";
import type { ComponentProps, ReactNode } from "react";
import { AppLink } from "./app-link.tsx";
import styles from "./button.module.css";
import { cx } from "./cx.ts";
import { Hidden } from "./hidden.tsx";
import { words } from "./words.ts";

type Look = {
  /** Primary: one per screen, the main job. Danger: destroys something; ask again before acting. */
  variant?: "primary" | "secondary" | "quiet" | "danger";
  /** At size 20. */
  icon?: ReactNode;
  children: ReactNode;
};
type AsLink = Look & {
  href: string;
  download?: boolean;
  /** Only where leaving would lose what was typed. */
  newTab?: boolean;
};
type AsButton = Look & {
  href?: undefined;
  /** Blocks a second tap and keeps the focus. Change the words too: "Sending…". */
  loading?: boolean;
} & Omit<ComponentProps<"button">, "children" | "className" | "style">;

export function Button({ variant = "primary", icon, children, ...rest }: AsLink | AsButton) {
  const className = cx(styles.button, styles[variant], "type-label-m");
  if (rest.href !== undefined) {
    const { newTab, ...link } = rest;
    if (!newTab) return <AppLink className={className} {...link}>{icon}{children}</AppLink>;
    return <AppLink className={className} {...link} target="_blank" rel="noreferrer">{icon}{children}<Hidden> {words.newTab}</Hidden></AppLink>;
  }
  const { loading = false, type = "button", onClick, href: _, ...props } = rest;
  return (
    <button
      {...props}
      type={loading ? "button" : type}
      onClick={loading ? undefined : onClick}
      aria-disabled={loading || undefined}
      className={className}
    >
      {loading ? <CircleNotchIcon size={20} className={styles.spinner} /> : icon}
      {children}
    </button>
  );
}
