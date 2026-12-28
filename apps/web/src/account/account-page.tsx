import type { ReactNode } from "react";
import { cx } from "../ui/cx.ts";
import { Logo } from "../ui/logo.tsx";
import { OnlineStatus } from "../ui/online-status.tsx";
import { OfflineBanner } from "../ui/states.tsx";
import styles from "./account-page.module.css";

type Props = {
  title: string;
  lead?: ReactNode;
  /** One thing to know first, such as "Your email is confirmed". */
  note?: string;
  /** Beside the brand: Sign out, once someone is signed in. */
  aside?: ReactNode;
  children: ReactNode;
};

/** Around the pages before the shop exists. A phone shows it plain; a wide screen puts it on a card. */
export const AccountPage = ({ title, lead, note, aside, children }: Props) => (
  <>
    <header className={styles.brand}>
      <p><Logo /></p>
      {aside}
    </header>
    <main className={styles.page}>
      <OnlineStatus><OfflineBanner /></OnlineStatus>
      <div className={styles.heading}>
        <h1 className="type-heading-l">{title}</h1>
        {lead ? <p className={cx("type-body-m", styles.quiet)}>{lead}</p> : null}
      </div>
      {note ? <p className={cx("type-body-m", styles.note)}>{note}</p> : null}
      {children}
    </main>
  </>
);

/** Fields, buttons, or the parts of a form. */
export const Stack = ({ gap = "fields", children }: { gap?: "sections" | "fields" | "actions"; children: ReactNode }) => <div className={styles[gap]}>{children}</div>;

/** A question and the button that answers it, at the foot of a page: "New to Kitabo?" */
export const Otherwise = ({ question, children }: { question: string; children: ReactNode }) => (
  <div className={styles.actions}>
    <p className={cx("type-body-m", styles.quiet)}>{question}</p>
    {children}
  </div>
);

export const Or = ({ children }: { children: string }) => <p className={cx("type-body-s", styles.or)}>{children}</p>;
