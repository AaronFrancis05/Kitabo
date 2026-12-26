import { ChartBarIcon, HouseIcon, ListIcon, ReviewIcon } from "@kitabo/icons";
import { AppLink } from "./app-link.tsx";
import { cx } from "./cx.ts";
import styles from "./nav.module.css";
import { type Place, placesFor, type Role, type ShellPaths } from "./places.ts";
import surface from "./row-surface.module.css";
import { words } from "./words.ts";

const icons = { home: HouseIcon, transactions: ListIcon, help: ReviewIcon, reports: ChartBarIcon };

type Props = {
  role: Role;
  paths: ShellPaths;
  /** The place this page belongs to. None for Settings and the like. */
  current?: Place;
  /** How many items wait for an answer. */
  helpCount: number;
};

/** The places: at the bottom of a phone, in the top bar on desktop. */
export const Nav = ({ role, paths, current, helpCount }: Props) => (
  <nav aria-label={words.places} className={styles.nav}>
    <ul className={styles.places}>
      {placesFor[role].map((place) => {
        const Icon = icons[place];
        const count = place === "help" ? helpCount : 0;
        return (
          <li key={place}>
            <AppLink
              href={paths[place]}
              prefetch="auto"
              aria-label={count > 0 ? `${words[place]}, ${words.items(count)}` : undefined}
              aria-current={place === current ? "page" : undefined}
              className={cx(styles.place, surface.surface)}
            >
              <Icon size={20} className={styles.icon} />
              <span className={styles.name}>{words[place]}</span>{" "}
              {count > 0 ? <span className={cx("type-caption", styles.count)}>{count > 99 ? "99+" : count}</span> : null}
            </AppLink>
          </li>
        );
      })}
    </ul>
  </nav>
);
