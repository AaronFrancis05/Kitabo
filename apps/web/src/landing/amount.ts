import { type MoneyValue, moneyText } from "../ui/money.tsx";

/** An amount inside a sentence, kept on one line: "You earned UGX 652,000". */
export function amount(value: MoneyValue): string {
  const { code, figure } = moneyText(value);
  return `${code}\u00a0${figure}`;
}
