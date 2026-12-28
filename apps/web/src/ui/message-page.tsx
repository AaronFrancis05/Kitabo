import type { ReactNode } from "react";
import { Logo } from "./logo.tsx";
import styles from "./message-page.module.css";

/** A page that only says something: not found, or something went wrong. Plain words and one next step. */
export const MessagePage = ({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) => (
  <main className={styles.page}>
    <p><Logo /></p>
    <h1 className="type-heading-l">{title}</h1>
    <p className="type-body-m">{children}</p>
    {action}
  </main>
);
