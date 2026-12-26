import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountPage } from "../../src/account/account-page.tsx";
import { paths } from "../../src/account/paths.ts";
import { signOut } from "../../src/account/setup-actions.ts";
import { SetupForm } from "../../src/account/setup-form.tsx";
import { words } from "../../src/account/words.ts";
import { webEnv } from "../../src/server/env.ts";
import { landingFor, signedIn } from "../../src/server/guard.ts";
import { Unreachable } from "../../src/shell/unreachable.tsx";
import { Button } from "../../src/ui/button.tsx";

export const metadata: Metadata = { title: words.setupTitle };

export default async function Setup() {
  const person = await signedIn(paths.setup);
  if (person?.shop) redirect(landingFor(person));
  const out = <form action={signOut}><Button type="submit" variant="quiet">{words.signOut}</Button></form>;
  if (!person) return <Unreachable title={words.setupTitle} here={paths.setup} aside={out} />;

  const legal = `${webEnv().NEXT_PUBLIC_API_URL.replace(/\/$/, "")}/legal`; // public text pages of the API
  return (
    <AccountPage title={words.setupTitle} aside={out}>
      <SetupForm terms={`${legal}/terms`} privacy={`${legal}/privacy`} />
    </AccountPage>
  );
}
