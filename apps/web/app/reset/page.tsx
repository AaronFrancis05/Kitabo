import type { Metadata } from "next";
import { AccountPage } from "../../src/account/account-page.tsx";
import { ResetForm } from "../../src/account/reset-form.tsx";
import { noteFrom, words } from "../../src/account/words.ts";

export const metadata: Metadata = { title: words.resetTitle };

type Props = { searchParams: Promise<{ note?: string | string[] }> };

export default async function Reset({ searchParams }: Props) {
  const { note } = await searchParams;
  return (
    <AccountPage title={words.resetTitle} lead={words.resetLead} note={noteFrom(words.resetNotes, note)}>
      <ResetForm />
    </AccountPage>
  );
}
