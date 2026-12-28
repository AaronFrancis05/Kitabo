import type { ReactNode } from "react";
import { paths } from "../account/paths.ts";
import { AppLink } from "../ui/app-link.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Logo } from "../ui/logo.tsx";
import styles from "./frame.module.css";
import onPhoto from "./on-photo.module.css";
import { words } from "./words.ts";

/** Over the first photo. A phone shows only the brand and Sign in: the button is under the headline. */
export const TopBar = () => (
  <header id="top" className={cx(styles.top, onPhoto.buttons)}>
    <div className={styles.bar}>
      <p><Logo /></p>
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

type Place = readonly [text: string, href: string];

const Links = ({ title, list, children }: { title: string; list: readonly Place[]; children?: ReactNode }) => (
  <div className={styles.group} data-reveal>
    <h3 className="type-label-m">{title}</h3>
    <ul>
      {list.map(([text, href]) => (
        <li key={href}><AppLink className={cx("type-body-m", styles.link)} href={href}>{text}</AppLink></li>
      ))}
    </ul>
    {children}
  </div>
);

export function Footer({ terms, privacy, supportEmail }: FooterLinks) {
  const { footer } = words;
  const email = supportEmail ?? footer.demoEmail;
  return (
    <footer className={styles.footer}>
      <div className={styles.inside}>
        <div className={styles.brand} data-reveal>
          <p className={styles.name}><Logo large /></p>
          <h2 className="type-heading-s">{footer.about}</h2>
          <p className={cx("type-body-m", styles.quiet)}>{footer.lead}</p>
        </div>
        <nav className={styles.groups} aria-label={footer.about}>
          <Links title={footer.explore} list={[[footer.send, "#send"], [words.proof, "#proof"], [words.how, "#how"], [words.questions, "#questions"]]} />
          <Links title={footer.account} list={[[words.create, paths.signUp], [words.signIn, paths.signIn], [footer.forgot, paths.reset]]} />
          <Links title={footer.legal} list={[[footer.terms, terms], [footer.privacy, privacy]]} />
          <Links title={footer.contact} list={[[email, `mailto:${email}`]]}>
            <p className={cx("type-body-m", styles.quiet, styles.place)}>{footer.place}</p>
          </Links>
        </nav>
        <div className={styles.last}>
          <p className="type-body-s">{footer.rights}</p>
          <p className="type-body-s">{footer.estimate}</p>
          <AppLink className={cx("type-label-m", styles.link)} href="#top">{footer.top}</AppLink>
        </div>
      </div>
    </footer>
  );
}
