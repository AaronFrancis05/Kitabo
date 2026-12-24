import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import styles from "./figures.module.css";
import { Money, moneyText, type MoneyValue } from "./money.tsx";
import { words } from "./words.ts";

/** Goes with every tax figure (invariant 14). The words are fixed, and nothing hides them. */
export const EstimateLabel = () => <span className={cx("type-caption", styles.quiet)}>{words.estimate}</span>;

export type ChangeProps = {
  /** The period it is compared with: "last week". */
  than: string;
  /**
   * Whether more is good for the owner. Profit and money in: "good". Money out: "neutral", because
   * buying more stock isn't bad news.
   */
  more: "good" | "neutral";
} & ({ direction: "more" | "less"; by: MoneyValue } | { direction: "same" });

/** How a figure moved. The words say more or less; the colour says good or bad for the owner. */
export function Change({ than, more, ...change }: ChangeProps) {
  if (change.direction === "same") return <span className={cx("type-caption", styles.change, styles.quiet)}>{words.same(than)}</span>;
  const { code, figure } = moneyText(change.by);
  const tone = more === "neutral" ? styles.quiet : change.direction === "more" ? styles.good : styles.bad;
  return (
    <span className={cx("type-caption", styles.change)}>
      <span className={cx("type-label-m", styles.by, tone)}>{`${code}\u00a0${figure}`}</span>{" "}
      <span className={styles.quiet}>{words[change.direction](than)}</span>
    </span>
  );
}

export type Stat =
  | { kind: "lead" | "figure"; label: string; value: MoneyValue | null; change?: ChangeProps }
  /** Always carries its label, so it takes nothing else. */
  | { kind: "tax"; label: string; value: MoneyValue | null };

function StatTile({ stat }: { stat: Stat }) {
  return (
    <div className={styles.tile}>
      <dt className={cx("type-body-s", styles.quiet)}>{stat.label}</dt>
      <dd className={styles.values}>
        <Money value={stat.value} size={stat.kind === "lead" ? "xl" : "l"} />
        {stat.kind === "tax" ? <EstimateLabel /> : stat.change ? <Change {...stat.change} /> : null}
      </dd>
    </div>
  );
}

/** Figures that belong together, in one container split by hairlines. At most one lead, first. */
export const StatGroup = ({ stats }: { stats: readonly Stat[] }) => (
  <dl className={styles.group}>
    {stats.map((stat) => <StatTile key={stat.label} stat={stat} />)}
  </dl>
);

type ReportLineProps = { label: string; value: MoneyValue | null; flow?: "in" | "out"; children?: undefined };

/** What it is and how much. Goes in ReportLines. */
export const ReportLine = ({ label, value, flow }: ReportLineProps) => (
  <div className={styles.line}>
    <dt className="type-body-m">{label}</dt>
    <dd><Money value={value} flow={flow} /></dd>
  </div>
);

/** Closes a block. The lines above it must add up to it. */
export const ReportTotal = ({ label, value, flow }: ReportLineProps) => (
  <div className={cx(styles.line, styles.total)}>
    <dt className="type-heading-s">{label}</dt>
    <dd><Money value={value} flow={flow} /></dd>
  </div>
);

export const ReportLines = ({ children }: { children: ReactNode }) => <dl>{children}</dl>;
