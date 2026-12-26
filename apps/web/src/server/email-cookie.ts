import "server-only";
import { cookies } from "next/headers";
import { paths } from "../account/paths.ts";
import { COOKIE } from "./session-cookie.ts";

const NAME = "kitabo-email";

/** Lets "Check your email" name the address without putting it in a link, where it would be logged (invariant 12). */
export async function rememberEmail(email: string) {
  (await cookies()).set(NAME, email, { ...COOKIE, path: paths.checkEmail, maxAge: 60 * 60 });
}

export const rememberedEmail = async () => (await cookies()).get(NAME)?.value;
