import { cx } from "../ui/cx.ts";
import { googleSans } from "./google-font.ts";
import mark from "./google-g.png";
import styles from "./google-button.module.css";
import { paths, type ReturnTo } from "./paths.ts";

/**
 * Built to Google's sign-in branding rules (V131): the words, colours, font and mark are Google's.
 * A plain link: our CSP would stop a form that ends on another site (F04 D13).
 */
export const GoogleButton = ({ next }: { next?: ReturnTo }) => (
  <a href={next ? `${paths.google}?next=${encodeURIComponent(next)}` : paths.google} className={cx(googleSans.variable, styles.google)}>
    <img src={mark.src} alt="" width={20} height={20} />
    Continue with Google
  </a>
);
