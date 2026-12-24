import { AppLink } from "./app-link.tsx";
import { cx } from "./cx.ts";
import styles from "./segmented-control.module.css";

type Props = {
  /** What the choice is about, for a screen reader: "Period". */
  label: string;
  /** Links, because the choice lives in the URL. Exactly one is current. */
  items: readonly { href: string; label: string; current?: boolean }[];
};

export const SegmentedControl = ({ label, items }: Props) => (
  <nav aria-label={label}>
    <ul className={styles.track}>
      {items.map(({ href, label, current }) => (
        <li key={href}>
          <AppLink
            href={href}
            replace
            scroll={false}
            aria-current={current ? "true" : undefined}
            className={cx(styles.segment, current ? "type-label-m" : "type-body-s")}
          >
            {label}
          </AppLink>
        </li>
      ))}
    </ul>
  </nav>
);
