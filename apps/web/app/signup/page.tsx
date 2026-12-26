import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountPage, Or, Otherwise } from "../../src/account/account-page.tsx";
import { CreateAccountForm } from "../../src/account/create-account-form.tsx";
import { GoogleButton } from "../../src/account/google-button.tsx";
import { paths } from "../../src/account/paths.ts";
import { words } from "../../src/account/words.ts";
import { landingFor, maybeSignedIn } from "../../src/server/guard.ts";
import { Button } from "../../src/ui/button.tsx";

export const metadata: Metadata = { title: words.create };

export default async function SignUp() {
  const person = await maybeSignedIn();
  if (person) redirect(landingFor(person));
  return (
    <AccountPage title={words.create} lead={words.createLead}>
      <GoogleButton />
      <Or>{words.or}</Or>
      <CreateAccountForm />
      <Otherwise question={words.haveAccount}>
        <Button variant="secondary" href={paths.signIn}>{words.signIn}</Button>
      </Otherwise>
    </AccountPage>
  );
}
