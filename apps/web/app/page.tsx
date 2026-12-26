import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Landing } from "../src/landing/landing.tsx";
import { words } from "../src/landing/words.ts";
import { webEnv } from "../src/server/env.ts";
import { landingFor, maybeSignedIn } from "../src/server/guard.ts";

export const metadata: Metadata = { title: { absolute: words.title }, description: words.description };

/** Someone signed in goes to their shop, as on Sign in. When that can't be told, they see the page. */
export default async function Home() {
  const person = await maybeSignedIn();
  if (person) redirect(landingFor(person));

  const { NEXT_PUBLIC_API_URL: api, NEXT_PUBLIC_SUPPORT_EMAIL: supportEmail } = webEnv();
  const legal = `${api.replace(/\/$/, "")}/legal`; // public text pages of the API
  return <Landing terms={`${legal}/terms`} privacy={`${legal}/privacy`} supportEmail={supportEmail} />;
}
