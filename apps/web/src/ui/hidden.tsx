import type { ReactNode } from "react";
import styles from "./hidden.module.css";

/** Text for a screen reader only. */
export const Hidden = ({ children }: { children: ReactNode }) => <span className={styles.hidden}>{children}</span>;
