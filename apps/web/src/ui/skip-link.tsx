import { cx } from "./cx.ts";
import styles from "./skip-link.module.css";
import { words } from "./words.ts";

/** First on a page with a bar of links over it. Goes to the page's `<main id="content" tabIndex={-1}>`. */
export const SkipLink = () => <a href="#content" className={cx("type-label-m", styles.skip)}>{words.skipToContent}</a>;
