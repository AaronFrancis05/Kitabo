import { StatGroup } from "../../../src/ui/figures.tsx";
import { PageFrame } from "../../../src/ui/page-frame.tsx";
import { Day, TransactionList, TransactionRow } from "../../../src/ui/transaction-list.tsx";
import { previewMeta, previewOnly } from "../preview-page.tsx";
import { ugx } from "../sample.tsx";

export const metadata = previewMeta("Busy");
const here = "/preview/busy";
const paths = { home: here, transactions: here, help: here, reports: here, team: here, billing: here, settings: here };
const NAMES = ["Nile Wholesalers", "Shop sales", "Achan Mary", "Kikuubo Packaging Supplies and Hardware", "Boda delivery"];
const CATEGORIES = ["Stock", "Sales", "Sales", "Shop supplies", "Transport and delivery"];
const DAYS = ["Sun 20 Dec", "Sat 19 Dec", "Fri 18 Dec", "Thu 17 Dec", "Wed 16 Dec"];

/** A busy shop's week, 50 payments, for the speed test (scripts/lighthouse.mjs, ADR-0052). */
export default function Busy() {
  previewOnly();
  return (
    <PageFrame title="Transactions" shop="Sample Shop" role="owner" current="transactions" helpCount={3} signOut={here} paths={paths}>
      <StatGroup
        stats={[
          { kind: "lead", label: "You earned", value: ugx(652000), change: { direction: "more", by: ugx(30000), than: "last week", more: "good" } },
          { kind: "figure", label: "Money in", value: ugx(1120500) },
          { kind: "figure", label: "Money out", value: ugx(468500) },
        ]}
      />
      <TransactionList>
        {DAYS.map((day, d) => (
          <Day key={day} day={day}>
            {Array.from({ length: 10 }, (_, i) => {
              const kind = i % NAMES.length;
              return (
                <TransactionRow
                  key={i}
                  kind="payment"
                  href={here}
                  date={day.slice(4)}
                  who={NAMES[kind] ?? ""}
                  category={CATEGORIES[kind] ?? ""}
                  flow={kind === 1 || kind === 2 ? "in" : "out"}
                  account={i % 2 ? "Cash" : "MTN"}
                  amount={ugx((d + 1) * (i + 3) * 1250)}
                  source={i % 2 ? { kind: "voice-note", name: "From your voice note" } : { kind: "statement", name: "From your MTN statement" }}
                  status={i === 3 ? "review" : undefined}
                />
              );
            })}
          </Day>
        ))}
      </TransactionList>
    </PageFrame>
  );
}
