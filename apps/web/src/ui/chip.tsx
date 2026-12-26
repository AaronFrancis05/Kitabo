import { CheckIcon } from "@kitabo/icons";
import type { ComponentProps, ReactNode } from "react";
import { AppLink } from "./app-link.tsx";
import styles from "./chip.module.css";
import { cx } from "./cx.ts";
import { Hidden } from "./hidden.tsx";
import { words } from "./words.ts";

type Look = {
  label: string;
  /** For a wallet, at size 16. */
  icon?: ReactNode;
  selected?: boolean;
  /** Kitabo isn't sure: "Stock?" with a dashed edge, read as "Suggested: Stock". */
  suggested?: boolean;
};
type AsLink = Look & { href: string };
type AsButton = Look & { href?: undefined } & Omit<ComponentProps<"button">, "children" | "className" | "style" | "aria-pressed">;

/** A category or a wallet to pick. A filter is a link, because it lives in the URL. Never in a list row. */
export function Chip({ label, icon, selected = false, suggested = false, ...rest }: AsLink | AsButton) {
  const className = styles.chip;
  const pill = (
    <span className={cx(styles.pill, selected && styles.selected, suggested && styles.suggested, "type-label-m")}>
      {selected ? <CheckIcon size={16} /> : icon}
      <span>
        {suggested ? <Hidden>{words.suggested} </Hidden> : null}
        {label}
        {suggested ? <span aria-hidden="true">?</span> : null}
      </span>
    </span>
  );
  if (rest.href !== undefined) {
    return <AppLink scroll={false} className={className} aria-current={selected ? "true" : undefined} {...rest}>{pill}</AppLink>;
  }
  const { href: _, ...props } = rest;
  return <button type="button" {...props} aria-pressed={selected} className={className}>{pill}</button>;
}

/** One row of chips. On a phone it scrolls sideways, the only thing that may. */
export const ChipRow = ({ label, children }: { label: string; children: ReactNode[] }) => (
  <ul aria-label={label} className={styles.row}>
    {children.map((chip, i) => <li key={i}>{chip}</li>)}
  </ul>
);
