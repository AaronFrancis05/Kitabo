import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { paths } from "../account/paths.ts";
import { COOKIE } from "./session-cookie.ts";

const NAME = "kitabo-email";
const Waiting = z.object({ email: z.string(), for: z.enum(["signup", "reset"]), sentAt: z.number() });
/** Who waits for an email here, for what, and when it was last sent (ms, 0 for not yet). */
export type Waiting = z.infer<typeof Waiting>;

/** Lets "Check your email" name the address without putting it in a link, where it would be logged (invariant 12). */
export async function waitFor(waiting: Waiting) {
  (await cookies()).set(NAME, JSON.stringify(waiting), { ...COOKIE, path: paths.checkEmail, maxAge: 60 * 60 });
}

export async function waitingFor(): Promise<Waiting | null> {
  try {
    return Waiting.parse(JSON.parse((await cookies()).get(NAME)?.value ?? ""));
  } catch {
    return null;
  }
}
