import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { paths, returnTo } from "../../../src/account/paths.ts";
import { authClient } from "../../../src/server/auth.ts";
import { callbackUrl, goTo } from "../../../src/server/redirects.ts";
import { COOKIE, NEXT_COOKIE } from "../../../src/server/session-cookie.ts";

/** "Continue with Google": keeps the secret half in a cookie and goes to Google by way of Supabase. */
export async function GET(request: NextRequest) {
  const auth = await authClient();
  const { data } = await auth.signInWithOAuth({ provider: "google", options: { redirectTo: await callbackUrl("google"), skipBrowserRedirect: true } });
  // Set even when empty, so an older try can't decide where this one ends.
  const next = returnTo(request.nextUrl.searchParams.get("next"));
  (await cookies()).set(NEXT_COOKIE, next ?? "", { ...COOKIE, path: paths.callback, maxAge: next ? 15 * 60 : 0 });
  return goTo(data.url ?? `${paths.signIn}?note=google`);
}
