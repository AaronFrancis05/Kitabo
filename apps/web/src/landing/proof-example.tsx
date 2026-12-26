import { CheckIcon, MomoStatementIcon } from "@kitabo/icons";
import { cx } from "../ui/cx.ts";
import { type Flow, Money, type MoneyValue } from "../ui/money.tsx";
import { Day, TransactionList, TransactionRow } from "../ui/transaction-list.tsx";
import { amount } from "./amount.ts";
import styles from "./proof-example.module.css";
import { payment } from "./sample.ts";
import { words } from "./words.ts";

const PROOF = "proof-example";

/** The payment in the books. It opens the proof beside it, which on a phone is further down. */
export const InTheBooks = () => (
  <TransactionList>
    <Day day={payment.day} level={3}>
      <TransactionRow
        kind="payment"
        flow="out"
        href={`#${PROOF}`}
        who={payment.who}
        date={payment.date}
        account={payment.account}
        amount={payment.amount}
        category={payment.category}
        source={{ kind: "statement", name: words.opens.fromStatement(payment.source) }}
      />
    </Day>
  </TransactionList>
);

type LineProps = { date: string; who: string; value: MoneyValue; flow: Flow; matched?: boolean };

const Line = ({ date, who, value, flow, matched = false }: LineProps) => (
  <li className={cx(styles.line, matched && styles.matched)} aria-current={matched || undefined}>
    <span className={cx("type-body-s", styles.date)}>{date}</span>
    <span className={cx("type-body-s", styles.who)}>{who}</span>
    <Money value={value} size="s" flow={flow} />
    {matched ? <span className={cx("type-caption", styles.balance)}>{words.opens.balance(amount(payment.balance))}</span> : null}
  </li>
);

/** A still example of the proof an owner opens (F07). "Technical details" is left out: nothing is folded here. */
export const ProofExample = () => (
  <div id={PROOF} className={styles.proof}>
    <div className={styles.head}>
      <Money value={payment.amount} flow="out" />
      <h3 className="type-body-m">{payment.who}</h3>
      <p className={cx("type-body-s", styles.quiet)}>{`${payment.category} · ${payment.account} · ${payment.day}, ${payment.time}`}</p>
    </div>
    <div className={styles.source}>
      <div className={styles.name}>
        <MomoStatementIcon size={20} />
        <p className="type-label-m">{payment.source}</p>
        <p className={cx("type-body-s", styles.quiet)}>{payment.where}</p>
      </div>
      <ul className={styles.lines}>
        <Line date={payment.before.date} who={payment.before.who} value={payment.before.amount} flow="in" />
        <Line date={payment.date} who={payment.who} value={payment.amount} flow="out" matched />
        <Line date={payment.after.date} who={payment.after.who} value={payment.after.amount} flow="out" />
      </ul>
    </div>
    <div className={styles.checks}>
      <h4 className="type-label-m">{words.opens.checked}</h4>
      <ul>
        {payment.checks.map((check) => (
          <li key={check} className="type-body-s"><CheckIcon size={20} />{check}</li>
        ))}
      </ul>
    </div>
  </div>
);
