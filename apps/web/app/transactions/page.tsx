import type { Metadata } from "next";
import { ComingPage } from "../../src/shell/coming-page.tsx";
import { words } from "../../src/ui/words.ts";

export const metadata: Metadata = { title: words.transactions };

export default function Page() {
  return <ComingPage place="transactions" />;
}
