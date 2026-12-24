import { Button } from "../../../src/ui/button.tsx";
import { List, ListRow } from "../../../src/ui/list-row.tsx";
import { PageFrame } from "../../../src/ui/page-frame.tsx";
import type { Place, Role } from "../../../src/ui/places.ts";
import { previewMeta, previewOnly } from "../preview-page.tsx";
import { SampleRows } from "../sample.tsx";

export const metadata = previewMeta("Shell");
const here = "/preview/shell";
const at = (place: Place) => `${here}?place=${place}`;
const paths = { home: at("home"), transactions: at("transactions"), help: at("help"), reports: at("reports"), team: `${here}?child=Team`, billing: `${here}?child=Billing`, settings: `${here}?child=Settings` };
const titles: Record<Place, string> = { home: "Home", transactions: "Transactions", help: "Needs your help", reports: "Reports" };

type Query = { role?: Role; place?: Place; child?: string; count?: string; email?: string; shop?: string };

export default async function Shell({ searchParams }: { searchParams: Promise<Query> }) {
  previewOnly();
  const { role = "owner", place = "transactions", child, count = "3", email = "help@example.invalid", shop = "Sample Shop" } = await searchParams;
  return (
    <PageFrame
      title={child ?? titles[place]}
      back={child ? { href: here, to: "Transactions" } : undefined}
      aside={child ? <Button variant="secondary" href={here}>Make a loan pack</Button> : undefined}
      savedAt="14:05"
      current={child ? undefined : place}
      helpCount={Number(count)}
      supportEmail={email || undefined}
      signOut={here}
      {...{ shop, role, paths }}
    >
      <SampleRows level={2} />
      <List label="Try">
        <ListRow href={`${here}?role=staff`} title="As staff" />
        <ListRow href={`${here}?role=accountant`} title="As an accountant" />
        <ListRow href={`${here}?child=Loan+pack`} title="A child page" />
        <ListRow href="/preview" title="Back to the parts" />
      </List>
    </PageFrame>
  );
}
