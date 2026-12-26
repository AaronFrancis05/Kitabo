import { paths } from "../account/paths.ts";
import { AppLink } from "../ui/app-link.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { words as shared } from "../ui/words.ts";
import styles from "./frame.module.css";
import { words } from "./words.ts";

/** Over the first photo. A phone shows only the brand and Sign in: the button is under the headline. */
export const TopBar = () => (
  <header className={styles.top}>
    <div className={styles.bar}>
      <p className="type-heading-m">{words.brand}</p>
      <nav className={styles.places} aria-label={words.places}>
        <Button variant="quiet" href="#how">{words.how}</Button>
        <Button variant="quiet" href="#proof">{words.proof}</Button>
        <Button variant="quiet" href="#questions">{words.questions}</Button>
      </nav>
      <div className={styles.account}>
        <Button variant="quiet" href={paths.signIn}>{words.signIn}</Button>
        <span className={styles.wideOnly}><Button variant="secondary" href={paths.signUp}>{words.create}</Button></span>
      </div>
    </div>
  </header>
);

export type FooterLinks = { terms: string; privacy: string; supportEmail?: string };

export function Footer({ terms, privacy, supportEmail }: FooterLinks) {
  const link = cx("type-label-m", styles.link);
  return (
    <footer className={styles.footer}>
      <p className="type-body-s">{words.footer.about}</p>
      <div className={styles.links}>
        <AppLink className={link} href={terms}>{words.footer.terms}</AppLink>
        <AppLink className={link} href={privacy}>{words.footer.privacy}</AppLink>
        {supportEmail ? <AppLink className={link} href={`mailto:${supportEmail}`}>{shared.getHelp}</AppLink> : null}
        <AppLink className={link} href={paths.signIn}>{words.signIn}</AppLink>
      </div>
      <p className="type-body-s">{words.footer.rights}</p>
    </footer>
  );
}
