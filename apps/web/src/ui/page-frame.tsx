import { ArrowLeftIcon } from "@kitabo/icons";
import type { ComponentProps, ReactNode } from "react";
import { cx } from "./cx.ts";
import { IconButton } from "./icon-button.tsx";
import { Nav } from "./nav.tsx";
import { OnlineStatus } from "./online-status.tsx";
import styles from "./page-frame.module.css";
import { ShopMenu } from "./shop-menu.tsx";
import { OfflineBanner } from "./states.tsx";
import { words } from "./words.ts";

type Props = {
  /** The page's one h1. Left out only when the content has its own. */
  title?: string;
  /** For a child page: where Back goes. On a phone, Back and the title replace the shop's name. */
  back?: { href: string; to: string };
  /** Beside the title, such as a button. */
  aside?: ReactNode;
  /** When what is shown was saved, for the Offline banner. */
  savedAt?: string;
  children: ReactNode;
} & Omit<ComponentProps<typeof Nav>, "paths"> & ComponentProps<typeof ShopMenu>;

/** Around every signed-in page. One HTML for phone and desktop: the stylesheet moves the pieces. */
export function PageFrame({ title, back, aside, savedAt, children, shop, role, paths, current, helpCount, supportEmail, signOut }: Props) {
  const online = <OnlineStatus><OfflineBanner savedAt={savedAt} /></OnlineStatus>;
  return (
    <div className={cx(styles.shell, back && styles.child)}>
      <a href="#content" className={cx("type-label-m", styles.skip)}>{words.skipToContent}</a>
      <header className={styles.header}>
        <div className={styles.bar}>
          <span className={cx("type-heading-m", styles.brand)}>Kitabo</span>
          <Nav {...{ role, paths, current, helpCount }} />
          <div className={styles.shop}><ShopMenu {...{ shop, role, paths, supportEmail, signOut }} /></div>
        </div>
      </header>
      <main id="content" tabIndex={-1} className={styles.main}>
        {back ? null : online}
        {title ? (
          <div className={styles.title}>
            {back ? <IconButton label={words.backTo(back.to)} icon={<ArrowLeftIcon size={20} />} href={back.href} /> : null}
            <h1>{title}</h1>
            {aside}
          </div>
        ) : null}
        {back ? online : null}
        {children}
      </main>
      {/* As high as the bar of places over it, so the last row can scroll clear. */}
      <div className={styles.clearance}><div /></div>
    </div>
  );
}
