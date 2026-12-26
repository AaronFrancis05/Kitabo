import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountPage, Otherwise } from "../../src/account/account-page.tsx";
import { paths } from "../../src/account/paths.ts";
import { SendAgainForm } from "../../src/account/send-again-form.tsx";
import { words } from "../../src/account/words.ts";
import { waitingFor } from "../../src/server/email-cookie.ts";
import { Button } from "../../src/ui/button.tsx";

export const metadata: Metadata = { title: words.checkEmail };

/** The same for an address with an account and one without (F04 D9). */
export default async function CheckEmail() {
  const waiting = await waitingFor();
  if (!waiting) redirect(paths.signUp);
  const reset = waiting.for === "reset";
  return (
    <AccountPage
      title={words.checkEmail}
      lead={
        reset
          ? `If ${waiting.email} has an account, look there for a link. It works for 1 hour, on this phone and in this browser.`
          : `Look for a link in ${waiting.email}. It works for 1 hour. No email? You may already have an account. If so, sign in.`
      }
    >
      <SendAgainForm>
        <Button variant="quiet" href={reset ? paths.reset : paths.signUp}>{words.otherEmail}</Button>
      </SendAgainForm>
      <Otherwise question={words.haveAccount}>
        <Button variant="secondary" href={paths.signIn}>{words.signIn}</Button>
      </Otherwise>
    </AccountPage>
  );
}
