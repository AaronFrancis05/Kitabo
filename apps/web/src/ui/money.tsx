import type { MoneyWire } from "@kitabo/contracts";
import { formatFigure, formatMoney } from "@kitabo/domain/display";
import { cx } from "./cx.ts";
import { Hidden } from "./hidden.tsx";
import styles from "./money.module.css";
import { words } from "./words.ts";

const LOCALE = "en-UG";
/** An unknown currency throws, because guessing its decimals would show a wrong amount. */
const CURRENCIES: Partial<Record<string, { exponent: number; spoken: string }>> = {
  UGX: { exponent: 0, spoken: "Uganda shillings" },
};

/** As the API sends it: `{ minor: "652000", currency: "UGX" }` (invariant 3). */
export type MoneyValue = MoneyWire;
/** For one movement of money. The amount itself has no sign; this carries it. */
export type Flow = "in" | "out";

/** What the reader sees and hears for an amount. Never typed by hand, never a float. */
export function moneyText(value: MoneyValue, flow?: Flow) {
  const currency = CURRENCIES[value.currency];
  if (!currency) throw new RangeError(`Unknown currency: ${value.currency}`);
  if (!/^-?\d+$/.test(value.minor)) throw new RangeError("Money must be a whole number of minor units");
  const minor = BigInt(value.minor);
  if (flow && minor < 0n) throw new RangeError("A movement has no sign of its own; flow carries it");
  type Amount = Parameters<typeof formatMoney>[0];
  const money = { minor: flow === "out" ? -minor : minor, currency: value.currency } as Amount;
  const sign = money.minor < 0n ? words.minus : flow === "in" && minor > 0n ? words.plus : "";
  const [code = "", figure = ""] = formatMoney(money, LOCALE, currency.exponent, { code: true, plus: flow === "in" }).split("\u00a0");
  return {
    code,
    figure,
    zero: minor === 0n,
    spoken: `${sign} ${formatFigure(money, LOCALE, currency.exponent)} ${currency.spoken}`.trim(),
  };
}

type Props = {
  /** `null` is an amount Kitabo doesn't have. It shows a dash, not a zero. */
  value: MoneyValue | null;
  /** XL: the one lead figure on a screen. L: beside it. M: rows. S: secondary. */
  size?: "xl" | "l" | "m" | "s";
  flow?: Flow;
};

/** Never cut: it may break after "UGX", and a large figure shrinks to its card only if it still doesn't fit. */
export function Money({ value, size = "m", flow }: Props) {
  const type = `type-money-${size}`;
  if (!value) {
    return (
      <span className={cx(type, styles.quiet)}>
        <span aria-hidden="true">–</span>
        <Hidden>{words.noAmount}</Hidden>
      </span>
    );
  }
  const { code, figure, zero, spoken } = moneyText(value, flow);
  return (
    <span className={cx(type, styles.money, styles[size], zero && styles.quiet)} data-length={lengthOf(figure)}>
      <span aria-hidden="true">
        <span className={styles.part}>{code}</span> <span className={styles.part}>{figure}</span>
      </span>
      <Hidden>{spoken}</Hidden>
    </span>
  );
}

/** How wide the figure is, for the size at which it still fits its card (money.module.css). */
const lengthOf = (figure: string) => (figure.length <= 7 ? 7 : figure.length <= 9 ? 9 : figure.length <= 11 ? 11 : 16);
