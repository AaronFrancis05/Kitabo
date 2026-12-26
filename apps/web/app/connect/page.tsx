import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountPage } from "../../src/account/account-page.tsx";
import { paths, signInThen } from "../../src/account/paths.ts";
import { words as account } from "../../src/account/words.ts";
import { ConnectCard } from "../../src/connect/connect-card.tsx";
import { connection } from "../../src/connect/connection.ts";
import { OnAComputer } from "../../src/connect/on-a-computer.tsx";
import { words } from "../../src/connect/words.ts";
import { claims } from "../../src/server/claims.ts";
import { landingFor, signedIn } from "../../src/server/guard.ts";
import { ShopPage } from "../../src/shell/shop-page.tsx";
import { ErrorPanel } from "../../src/ui/states.tsx";

export const metadata: Metadata = { title: words.connect };

/** `nakato@example.com` → `n•••@example.com`, as the bot writes it. */
const masked = (email = "") => `${[...email][0] ?? ""}•••${email.slice(Math.max(0, email.lastIndexOf("@")))}`;

export default async function Connect() {
  const person = await signedIn(paths.connect);
  if (!person) return <AccountPage title={words.connect}><ErrorPanel what={account.unreachable} next={account.unreachableNext} retry={paths.connect} /></AccountPage>;
  if (!person.shop) redirect(paths.setup);

  const now = await connection();
  if (now && "failed" in now && now.failed === "signed_out") redirect(signInThen(paths.connect));
  // When the API can't say, the code itself is still good: show it, and let the page ask again.
  const status = person.phone ? "connected" : !now ? "none" : "failed" in now ? "waiting" : now.status;
  return (
    <ShopPage shop={person.shop}>
      <ConnectCard
        status={status}
        code={now?.code}
        question={words.question(masked((await claims())?.email), person.shop.name)}
        computer={now ? <OnAComputer url={now.code.url} /> : null}
        later={landingFor(person)}
      />
    </ShopPage>
  );
}
