import { cx } from "../ui/cx.ts";
import styles from "./connect-card.module.css";
import { QrCode } from "./qr-code.tsx";
import { words } from "./words.ts";

/** "256700000000" → "+256 700 000 000", in threes from the end. */
const readable = (digits: string) => `+${digits.replace(/\B(?=(\d{3})+$)/g, " ")}`;

/** For a wide screen: scan the code with a phone, or send it to Kitabo's number (F04 D5.3). */
export function OnAComputer({ url }: { url: string }) {
  return (
    <div className={styles.computer}>
      <QrCode text={url} label={words.qr} />
      <div>
        <p className="type-body-s">{words.scan}</p>
        <p className="type-body-s">{words.orSend} <strong className={cx("type-label-m", styles.number)}>{readable(new URL(url).pathname.slice(1))}</strong></p>
      </div>
    </div>
  );
}
