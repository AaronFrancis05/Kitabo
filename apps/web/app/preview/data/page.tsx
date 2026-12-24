import { CalendarBlankIcon, CashIcon, GearIcon, SignOutIcon, WalletIcon } from "@kitabo/icons";
import { Chip, ChipRow } from "../../../src/ui/chip.tsx";
import { Disclosure } from "../../../src/ui/disclosure.tsx";
import { Change, EstimateLabel, ReportLine, ReportLines, ReportTotal, StatGroup } from "../../../src/ui/figures.tsx";
import { List, ListRow } from "../../../src/ui/list-row.tsx";
import { Money } from "../../../src/ui/money.tsx";
import { StateBadge } from "../../../src/ui/state-badge.tsx";
import { PreviewPage, PreviewSection, previewMeta } from "../preview-page.tsx";
import styles from "../preview.module.css";
import { LongestRows, SampleRows, ugx } from "../sample.tsx";

export const metadata = previewMeta("Data");
const here = "/preview/data";
const than = "last week";

export default async function Data({ searchParams }: { searchParams: Promise<{ category?: string }> }) {
  const { category = "Sales" } = await searchParams;
  const filter = (label: string) => ({ label, href: `${here}?category=${label}`, selected: label === category });
  return (
    <PreviewPage title="Data">
      <PreviewSection title="State badge">
        <div className={styles.line}>
          {(["match", "review", "error", "offline", "waiting"] as const).map((state) => <StateBadge key={state} state={state} />)}
        </div>
      </PreviewSection>

      <PreviewSection title="Money">
        {(["xl", "l", "m", "s"] as const).map((size) => (
          <div key={size} className={styles.line}>
            <Money size={size} value={ugx(652000)} />
            <Money size={size} value={ugx(30000)} flow="in" />
            <Money size={size} value={ugx(45000)} flow="out" />
            <Money size={size} value={ugx(0)} />
            <Money size={size} value={null} />
          </div>
        ))}
      </PreviewSection>

      <PreviewSection title="Change">
        <div className={styles.line}>
          <Change direction="more" by={ugx(30000)} than={than} more="good" />
          <Change direction="less" by={ugx(106500)} than={than} more="good" />
          <Change direction="more" by={ugx(11000)} than={than} more="neutral" />
          <Change direction="same" than={than} more="good" />
        </div>
        <p><EstimateLabel /></p>
      </PreviewSection>

      <PreviewSection title="Stat group">
        <StatGroup
          stats={[
            { kind: "lead", label: "You earned", value: ugx(652000), change: { direction: "more", by: ugx(30000), than, more: "good" } },
            { kind: "figure", label: "Money in", value: ugx(1120500), change: { direction: "more", by: ugx(41000), than, more: "good" } },
            { kind: "figure", label: "Money out", value: ugx(468500), change: { direction: "more", by: ugx(11000), than, more: "neutral" } },
          ]}
        />
        <StatGroup
          stats={[
            { kind: "lead", label: "You earned", value: ugx(150000000), change: { direction: "more", by: ugx(30000), than, more: "good" } },
            { kind: "figure", label: "Money in", value: ugx(150000000) },
            { kind: "tax", label: "Tax for 2026/27", value: ugx(295271) },
          ]}
        />
      </PreviewSection>

      <PreviewSection title="Chips">
        <ChipRow label="Category">
          {["Sales", "Stock", "Rent", "Transport and delivery", "Mobile money charges"].map((c) => <Chip key={c} {...filter(c)} />)}
        </ChipRow>
        <ChipRow label="Account">
          {[["MTN", WalletIcon], ["Airtel", WalletIcon], ["Cash", CashIcon]].map(([name, Icon]) => {
            const Mark = Icon as typeof WalletIcon;
            return <Chip key={String(name)} {...filter(String(name))} icon={<Mark size={16} />} />;
          })}
        </ChipRow>
        <div className={styles.line}>
          <Chip label="Stock" suggested />
          <Chip label="Rent" selected />
        </div>
      </PreviewSection>

      <PreviewSection title="Transactions">
        <SampleRows />
      </PreviewSection>
      <PreviewSection title="Transactions, longest">
        <LongestRows />
      </PreviewSection>

      <PreviewSection title="List rows">
        <List label="Examples">
          <ListRow href={here} icon={<CalendarBlankIcon size={20} />} title="Billing" detail="Until when Kitabo is on" />
          <ListRow href={here} icon={<GearIcon size={20} />} title="Language" value="English" />
          <ListRow title="Nabirye Grace" detail="Staff" status="Invited" />
          <ListRow button={{}} icon={<SignOutIcon size={20} />} title="Sign out" />
        </List>
      </PreviewSection>

      <PreviewSection title="Report lines">
        <ReportLines>
          <ReportLine label="Sales" value={ugx(4344500)} flow="in" />
          <ReportLine label="Stock" value={ugx(1240000)} flow="out" />
          <ReportLine label="Mobile money charges" value={ugx(706000)} flow="out" />
          <ReportTotal label="You earned" value={ugx(2398500)} />
        </ReportLines>
      </PreviewSection>

      <PreviewSection title="Folds">
        <Disclosure title="MTN" value={ugx(311500)}><p className="type-body-s">27 payments</p></Disclosure>
        <Disclosure title="Technical details"><p className="type-body-s">Read by version 3 on 20 Dec, 19:02.</p></Disclosure>
      </PreviewSection>
    </PreviewPage>
  );
}
