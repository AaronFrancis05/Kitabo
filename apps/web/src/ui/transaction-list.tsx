import { CaretRightIcon, ChatTextIcon, EfrisReceiptIcon, MomoStatementIcon, ReceiptPhotoIcon, TransferIcon, VoiceNoteIcon } from "@kitabo/icons";
import type { ReactNode } from "react";
import { AppLink } from "./app-link.tsx";
import { cx } from "./cx.ts";
import { Hidden } from "./hidden.tsx";
import { type Flow, Money, type MoneyValue } from "./money.tsx";
import surface from "./row-surface.module.css";
import { LineBlock } from "./skeleton.tsx";
import { StateBadge } from "./state-badge.tsx";
import styles from "./transaction-list.module.css";
import { words } from "./words.ts";

const sources = {
  statement: MomoStatementIcon,
  "fiscal-receipt": EfrisReceiptIcon,
  "receipt-photo": ReceiptPhotoIcon,
  "voice-note": VoiceNoteIcon,
  text: ChatTextIcon,
};

type Common = {
  /** Opens its proof. */
  href: string;
  who: string;
  /** "19 Dec". Shown on desktop; on a phone the day header says it. */
  date: string;
  /** "MTN", or "MTN, Cash" for a transfer. */
  account: string;
  amount: MoneyValue;
};
type Payment = Common & {
  kind: "payment";
  flow: Flow;
  category: string;
  /** `name` is what a screen reader says: "From your MTN statement". */
  source: { kind: keyof typeof sources; name: string };
  /** The one mark a row may have. A confirmed row has none. */
  status?: "review" | "waiting";
};
/** One row for the pair. It is neither earned nor spent, so it has no sign: only the charge is a cost (invariant 6). */
type Transfer = Common & { kind: "transfer"; charge?: MoneyValue };

/** One movement of money: one link, read as who, amount, category, account, state. */
export function TransactionRow(row: Payment | Transfer) {
  const Source = row.kind === "payment" ? sources[row.source.kind] : TransferIcon;
  const marked = row.kind === "payment" && row.status !== undefined;
  return (
    <li>
      <AppLink href={row.href} className={cx(styles.row, surface.surface)}>
        <span className={cx("type-body-s", styles.date)} aria-hidden="true">{row.date}</span>
        <span className={styles.line}>
          <span className={cx("type-body-m", styles.who)}>{row.who}</span>
          <span className={styles.amount}><Money value={row.amount} flow={row.kind === "payment" ? row.flow : undefined} /></span>
        </span>
        <span className={styles.line}>
          <span className={cx("type-body-s", styles.details)}>
            <Source size={16} className={styles.source} />
            {row.kind === "payment" ? <Hidden>{row.source.name}, </Hidden> : null}
            <span className={cx(styles.what, marked && styles.twoLines)}>
              <span className={styles.category}>{row.kind === "payment" ? row.category : words.transfer}</span>
              <span className={cx(styles.account, row.kind === "transfer" && styles.wideOnly)}>
                <span className={styles.dot}>{" · "}</span>
                {row.account}
              </span>
            </span>
          </span>
          {row.kind === "transfer" ? (
            row.charge ? (
              <span className={styles.mark}>
                <span className={cx("type-caption", styles.quiet)}>{words.charge}</span> <Money value={row.charge} size="s" flow="out" />
              </span>
            ) : null
          ) : row.status ? (
            <span className={styles.mark}><StateBadge state={row.status} size="s" /></span>
          ) : null}
        </span>
        <CaretRightIcon size={16} className={styles.opens} />
      </AppLink>
    </li>
  );
}

/** Holds the place of a row while it loads, at the same size. */
export const TransactionRowSkeleton = () => (
  <li>
    <div className={styles.row}>
      <span className={styles.date}><LineBlock type="type-body-s" width={48} height={14} /></span>
      <span className={styles.line}>
        <span className={styles.who}><LineBlock type="type-body-m" width={144} height={16} /></span>
        <span className={styles.amount}><LineBlock type="type-money-m" width={104} height={16} /></span>
      </span>
      <span className={styles.line}>
        <span className={styles.details}>
          <span className={styles.what}>
            <span className={styles.category}><LineBlock type="type-body-s" width={96} height={14} /></span>
            <span className={cx(styles.account, styles.wideOnly)}><LineBlock type="type-body-s" width={48} height={14} /></span>
          </span>
        </span>
      </span>
    </div>
  </li>
);

type DayProps = {
  /** "Sat 19 Dec", the business date in Kampala. */
  day: string;
  /** One below the heading the list sits under. */
  level?: 2 | 3;
  children: ReactNode;
};

export function Day({ day, level = 2, children }: DayProps) {
  const Heading = `h${level}` as const;
  return (
    <div className={styles.day}>
      <Heading className={cx("type-label-m", styles.dayHeader)}>{day}</Heading>
      <ul>{children}</ul>
    </div>
  );
}

/**
 * Days of payments. Every row is one link that says everything, so this is a list, not a table; the
 * column names on desktop are for the eye only.
 */
export const TransactionList = ({ children }: { children: ReactNode }) => (
  <div className={styles.list}>
    <div className={cx("type-caption", styles.row, styles.columns)} aria-hidden="true">
      <span className={styles.date}>{words.columns.date}</span>
      <span className={styles.who}>{words.columns.who}</span>
      <span className={styles.category}>{words.columns.category}</span>
      <span className={styles.account}>{words.columns.account}</span>
      <span className={styles.amount}>{words.columns.amount}</span>
    </div>
    {children}
  </div>
);
