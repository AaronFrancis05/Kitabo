import { ArrowLeftIcon } from "@kitabo/icons";
import { cx } from "../ui/cx.ts";
import { LogoMark } from "../ui/logo.tsx";
import { amount } from "./amount.ts";
import styles from "./chat.module.css";
import { week } from "./sample.ts";
import { words } from "./words.ts";

/** The Monday message, in a neutral picture of WhatsApp: its structure, without its logo or green. */
export const Chat = () => (
  <figure className={styles.message}>
    <div className={styles.chat}>
      <div className={styles.header}>
        <ArrowLeftIcon size={24} />
        <span className={styles.face}><LogoMark /></span>
        <div>
          <p className="type-label-m">{words.brand}</p>
          <p className={cx("type-caption", styles.quiet)}>{words.chat.kind}</p>
        </div>
      </div>
      <div className={styles.messages}>
        <p className={cx("type-caption", styles.day)}>{week.sentOn}</p>
        <div className={cx("type-body-m", styles.bubble)} data-message>
          <p>{words.chat.week(week.range)}</p>
          <p>{words.chat.earned(amount(week.earned))}</p>
          <p>{words.chat.moneyIn(amount(week.moneyIn))}</p>
          <p>{words.chat.moneyOut(amount(week.moneyOut))}</p>
          <p>{words.chat.waiting(week.waiting.count, amount(week.waiting.amount))}</p>
          <p className={cx("type-caption", styles.time)}>{week.sentAt}</p>
        </div>
      </div>
    </div>
    <figcaption className={cx("type-caption", styles.quiet)}>{words.earned.caption}</figcaption>
  </figure>
);
