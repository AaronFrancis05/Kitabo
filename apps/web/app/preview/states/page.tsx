import type { BlockState } from "../../../src/ui/block-state.ts";
import { Button } from "../../../src/ui/button.tsx";
import { StatGroup } from "../../../src/ui/figures.tsx";
import { OnlineStatus } from "../../../src/ui/online-status.tsx";
import { LineSkeleton, Loading, StatGroupSkeleton } from "../../../src/ui/skeleton.tsx";
import { Banner, EmptyState, ErrorPanel, OfflineBanner, StateBlock } from "../../../src/ui/states.tsx";
import { Day, TransactionList, TransactionRow, TransactionRowSkeleton } from "../../../src/ui/transaction-list.tsx";
import { PreviewPage, PreviewSection, previewMeta } from "../preview-page.tsx";
import { ugx } from "../sample.tsx";

export const metadata = previewMeta("States");
const here = "/preview/states";
type Week = { profit: string };
const states: BlockState<Week>[] = [
  { status: "loading" },
  { status: "ready", data: { profit: "652000" } },
  { status: "empty" },
  { status: "error", what: "Your week didn’t load", lastGood: "14:05" },
];

export default function States() {
  return (
    <PreviewPage title="States">
      <OnlineStatus><OfflineBanner savedAt="14:05" /></OnlineStatus>
      <PreviewSection title="One block in each state">
        {states.map((state) => (
          <div key={state.status} data-testid={`block-${state.status}`}>
            <StateBlock
              state={state}
              retry={here}
              loading={<Loading><StatGroupSkeleton tiles={1} /></Loading>}
              empty={<EmptyState title="No payments yet" action={<Button href={here}>Open WhatsApp</Button>}>Send your MoMo statement on WhatsApp. Your payments will show here.</EmptyState>}
            >
              {({ profit }) => <StatGroup stats={[{ kind: "lead", label: "You earned", value: ugx(profit), change: { direction: "more", by: ugx(30000), than: "last week", more: "good" } }]} />}
            </StateBlock>
          </div>
        ))}
      </PreviewSection>
      <PreviewSection title="Rows, loading and loaded">
        <Loading>
          <TransactionList><Day day="Sat 19 Dec"><TransactionRowSkeleton /></Day></TransactionList>
        </Loading>
        <TransactionList>
          <Day day="Sat 19 Dec" level={3}>
            <TransactionRow kind="payment" href={here} date="19 Dec" who="Nile Wholesalers" flow="out" amount={ugx(190000)} category="Stock" account="MTN" source={{ kind: "statement", name: "From your MTN statement" }} />
          </Day>
        </TransactionList>
        <Loading><LineSkeleton /></Loading>
      </PreviewSection>
      <PreviewSection title="Empty, finished">
        <EmptyState title="Nothing needs your answer" action={<Button variant="secondary" href={here}>See transactions</Button>}>Every payment Kitabo has read is in your books.</EmptyState>
      </PreviewSection>
      <PreviewSection title="Error, no earlier data">
        <ErrorPanel what="Your report didn’t load" retry={here} />
      </PreviewSection>
      <PreviewSection title="Banners">
        <Banner state="match">Your MTN statement and your books agree.</Banner>
        <Banner state="review">3 payments need your answer before they go in your books.</Banner>
        <Banner state="error">Kitabo couldn’t read your last file. Send the PDF again on WhatsApp.</Banner>
        <Banner state="offline">Showing what was saved at 14:05.</Banner>
      </PreviewSection>
    </PreviewPage>
  );
}
