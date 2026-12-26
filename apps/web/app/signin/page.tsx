import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountPage, Or, Otherwise } from "../../src/account/account-page.tsx";
import { GoogleButton } from "../../src/account/google-button.tsx";
import { paths, returnTo } from "../../src/account/paths.ts";
import { SignInForm } from "../../src/account/sign-in-form.tsx";
import { type SignInNote, words } from "../../src/account/words.ts";
import { webEnv } from "../../src/server/env.ts";
import { landingFor, maybeSignedIn } from "../../src/server/guard.ts";
import { Button } from "../../src/ui/button.tsx";

export const metadata: Metadata = { title: words.signIn };

type Props = { searchParams: Promise<{ next?: string | string[]; note?: string | string[]; again?: string | string[] }> };

export default async function SignIn({ searchParams }: Props) {
  const { next, note, again } = await searchParams;
  const person = again ? null : await maybeSignedIn();
  if (person) redirect(returnTo(next) ?? landingFor(person));

  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key } = webEnv();
  return (
    <AccountPage title={words.signInTitle} note={typeof note === "string" && Object.hasOwn(words.notes, note) ? words.notes[note as SignInNote] : undefined}>
      <GoogleButton next={returnTo(next)} />
      <Or>{words.or}</Or>
      <noscript><p className="type-body-m">{words.needsScript}</p></noscript>
      <SignInForm auth={{ url, key }} next={returnTo(next)} />
      <Otherwise question={words.newHere}>
        <Button variant="secondary" href={paths.signUp}>{words.create}</Button>
      </Otherwise>
    </AccountPage>
  );
}
