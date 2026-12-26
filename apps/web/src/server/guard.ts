import "server-only";
import { MeResponse } from "@kitabo/contracts";
import { redirect } from "next/navigation";
import { cache } from "react";
import { paths, type ReturnTo, signInThen } from "../account/paths.ts";
import type { Role } from "../ui/places.ts";
import { callApi } from "./api.ts";

/** Who is signed in, and their shops. Asked once per page, however many parts need it. */
export const me = cache(() => callApi("/v1/me", MeResponse));

export type Shop = { business_id: string; name: string; role: Role };
export type Person = { shop: Shop | null; phone: string | null };

/** The oldest shop they work in. A lender's view is a page of its own (F16), not a shop of theirs. */
function personFrom({ shops, whatsapp }: MeResponse): Person {
  const shop = shops.find((s): s is Shop => s.role !== "sacco_viewer") ?? null;
  return { shop, phone: whatsapp.phone_masked };
}

/**
 * At the top of every signed-in page and action. Without a session it goes to Sign in and comes back
 * here afterwards. Null means the API or Supabase can't be reached: say so, and sign nobody out (D6).
 */
export async function signedIn(here: ReturnTo): Promise<Person | null> {
  const answer = await me();
  if (answer.ok) return personFrom(answer.data);
  if (answer.code === "signed_out") redirect(signInThen(here));
  return null;
}

/** For the pages anyone may open, such as Sign in: a person only when that is certain. */
export async function maybeSignedIn(): Promise<Person | null> {
  const answer = await me();
  return answer.ok ? personFrom(answer.data) : null;
}

/** Where someone starts (D14): staff have no Home. When that can't be told, Home, which says what is wrong. */
export const landingFor = ({ shop }: Person) => (!shop ? paths.setup : shop.role === "staff" ? paths.transactions : paths.home);

/** The same, right after signing in: `me` may still hold the answer from before. */
export async function landing(): Promise<string> {
  const answer = await callApi("/v1/me", MeResponse);
  return answer.ok ? landingFor(personFrom(answer.data)) : paths.home;
}
