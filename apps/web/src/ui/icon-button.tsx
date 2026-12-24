import type { ComponentProps, ReactNode } from "react";
import { AppLink } from "./app-link.tsx";
import { cx } from "./cx.ts";
import styles from "./icon-button.module.css";

type Look = {
  /** What a screen reader says. Without it this doesn't compile. */
  label: string;
  /** At size 20. */
  icon: ReactNode;
  variant?: "secondary" | "quiet";
};
type AsLink = Look & { href: string };
type AsButton = Look & { href?: undefined } & Omit<ComponentProps<"button">, "children" | "className" | "style" | "aria-label">;

/** 44 × 44 with only an icon. */
export function IconButton({ label, icon, variant = "quiet", ...rest }: AsLink | AsButton) {
  const className = cx(styles.button, styles[variant]);
  if (rest.href !== undefined) {
    return <AppLink className={className} aria-label={label} {...rest}>{icon}</AppLink>;
  }
  const { href: _, ...props } = rest;
  return <button type="button" {...props} aria-label={label} className={className}>{icon}</button>;
}
