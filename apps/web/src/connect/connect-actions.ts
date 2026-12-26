"use server";

import { redirect } from "next/navigation";
import { paths, signInThen } from "../account/paths.ts";
import type { FormState } from "../account/use-form.ts";
import { words as account } from "../account/words.ts";
import { getCode, liveCode } from "../server/connect-code.ts";
import { signedIn } from "../server/guard.ts";
import { words } from "./words.ts";

/** A new code for the person's own shop, which the API names, never the form (invariant 1). */
export async function newCode(): Promise<FormState> {
  const person = await signedIn(paths.connect);
  if (!person) return { problem: account.errors.offline };
  if (!person.shop) redirect(paths.setup);

  const failed = await getCode(person.shop.business_id);
  switch (failed) {
    case undefined:
      return { done: words.yourNewCode([...((await liveCode())?.code ?? "")].filter((c) => c !== "-").join(" ")) };
    case "reauth_required":
      return { signInAgain: true };
    case "rate_limited":
      return { problem: words.tooMany };
    case "already_connected":
      redirect(paths.connect);
    case "signed_out":
      redirect(signInThen(paths.connect));
    default:
      return { problem: failed === "unavailable" ? account.errors.offline : account.errors.busy };
  }
}
