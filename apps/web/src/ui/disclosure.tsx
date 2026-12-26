import { CaretDownIcon } from "@kitabo/icons";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import styles from "./disclosure.module.css";
import { Money, type MoneyValue } from "./money.tsx";
import surface from "./row-surface.module.css";

type Props = {
  title: string;
  /** Shown while it is folded too, as on a folded wallet. */
  value?: MoneyValue;
  children: ReactNode;
};

/** Folds open in place, so it has a down arrow. The browser does the work, and says open or closed. */
export const Disclosure = ({ title, value, children }: Props) => (
  <details className={styles.fold}>
    <summary className={cx(styles.summary, surface.surface)}>
      <span className={cx(value ? "type-body-m" : "type-body-s", styles.title, !value && styles.quiet)}>{title}</span>
      {value ? <Money value={value} /> : null}
      <CaretDownIcon size={20} className={styles.arrow} />
    </summary>
    <div className={styles.content}>{children}</div>
  </details>
);
