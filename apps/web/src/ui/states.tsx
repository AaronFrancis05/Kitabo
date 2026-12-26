import { WarningCircleIcon } from "@kitabo/icons";
import type { ReactNode } from "react";
import type { BlockState } from "./block-state.ts";
import { Button } from "./button.tsx";
import { cx } from "./cx.ts";
import { type State, stateLook } from "./state.ts";
import styles from "./states.module.css";
import { words } from "./words.ts";

/** Before there is anything, or when a list is finished. Plain words and one next step. Never while loading. */
export const EmptyState = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
  <section className={styles.panel}>
    <div className={styles.words}>
      <h2 className="type-heading-s">{title}</h2>
      <p className={cx("type-body-m", styles.quiet)}>{children}</p>
    </div>
    {action}
  </section>
);

type ErrorPanelProps = {
  /** "Your week didn’t load". Never a code, never the owner's fault. */
  what: string;
  /** What to do next. By default: the records are safe, check the connection. */
  next?: string;
  lastGood?: string;
  /** "Try again": a link to the same page, so it works without JavaScript, or a Button of your own. */
  retry: string | ReactNode;
};

/** Sits in the block that failed; the rest of the page keeps working. */
export const ErrorPanel = ({ what, next = words.recordsSafe, lastGood, retry }: ErrorPanelProps) => (
  <div role="alert" className={cx(styles.panel, styles.fades)}>
    <div className={styles.failed}>
      <WarningCircleIcon size={20} />
      <div className={styles.words}>
        <p className={cx("type-label-m", styles.error)}>{what}</p>
        <p className="type-body-s">{next}</p>
        {lastGood ? <p className={cx("type-caption", styles.quiet)}>{words.lastLoaded(lastGood)}</p> : null}
      </div>
    </div>
    {typeof retry === "string" ? <Button variant="secondary" href={retry}>{words.tryAgain}</Button> : retry}
  </div>
);

type BannerProps = {
  state: Exclude<State, "waiting">;
  children: ReactNode;
  /** Off when the banner sits in a region that is already announced. */
  announced?: boolean;
};

/** One message for the whole page, above the content. One at a time: Offline, then Error, Review, Match. */
export function Banner({ state, children, announced = true }: BannerProps) {
  const { label, Icon } = stateLook[state];
  return (
    <div role={announced ? (state === "error" ? "alert" : "status") : undefined} className={cx(styles.banner, styles.fades, styles[state])}>
      <Icon size={20} />
      <div>
        <p className="type-label-m">{label}</p>
        <p className={cx("type-body-s", styles.message)}>{children}</p>
      </div>
    </div>
  );
}

/** Goes in OnlineStatus, which announces it. `savedAt` is when what is shown was saved. */
export const OfflineBanner = ({ savedAt }: { savedAt?: string }) => (
  <Banner state="offline" announced={false}>{savedAt ? words.showingSaved(savedAt) : words.offlineNothingSaved}</Banner>
);

type BlockProps<T> = {
  state: BlockState<T>;
  /** At the size of the real thing, so nothing shifts. */
  loading: ReactNode;
  empty: ReactNode;
  /** Where "Try again" goes: this page. */
  retry: string;
  children: (data: T) => ReactNode;
};

/** Shows a block in whichever state it is in. Every data block goes through it. */
export function StateBlock<T>({ state, loading, empty, retry, children }: BlockProps<T>) {
  switch (state.status) {
    case "loading":
      return loading;
    case "empty":
      return empty;
    case "error":
      return <ErrorPanel what={state.what} lastGood={state.lastGood} retry={retry} />;
    case "ready":
      return children(state.data);
  }
}
