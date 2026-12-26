import type { AuthError } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import type { NextRequest } from "next/server";
import { CAME_FROM, type CameFrom, paths, returnTo } from "../../../../src/account/paths.ts";
import type { SignInNote } from "../../../../src/account/words.ts";
import { authClient, replacedSession } from "../../../../src/server/auth.ts";
import { landing } from "../../../../src/server/guard.ts";
import { logProblem } from "../../../../src/server/log.ts";
import { goTo } from "../../../../src/server/redirects.ts";
import { NEXT_COOKIE } from "../../../../src/server/session-cookie.ts";

const signIn = (note: SignInNote) => `${paths.signIn}?note=${note}`;

/** Google said no, or the link was used or is too old. */
const refused = (from: CameFrom) => (from === "google" ? signIn("google") : from === "reset" ? `${paths.reset}?note=old-link` : signIn("old-link"));

function afterError(from: CameFrom, { code, status }: AuthError): string {
  // The link was good, but another browser asked for it, or this one asked again since (V252, D8).
  if (code === "pkce_code_verifier_not_found" || code === "bad_code_verifier") {
    return from === "signup" ? signIn("confirmed") : from === "reset" ? `${paths.reset}?note=other-browser` : signIn("google");
  }
  return !status || status === 429 || status >= 500 ? signIn("busy") : refused(from);
}

async function finish(from: CameFrom, code: string | null): Promise<string> {
  if (!code) return refused(from);
  const old = await replacedSession();
  const { error } = await (await authClient()).exchangeCodeForSession(code);
  if (error) {
    logProblem(`sign in by ${from}`, { status: error.status, code: error.code });
    return afterError(from, error);
  }
  await old.end();
  if (from === "reset") return paths.newPassword;
  const jar = await cookies();
  const next = from === "google" ? returnTo(jar.get(NEXT_COOKIE)?.value) : undefined;
  jar.set(NEXT_COOKIE, "", { path: paths.callback, maxAge: 0 });
  return next ?? (await landing());
}

/** Supabase sends people back here from an email link or from Google, with a code that only this browser can use. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ from: string }> }) {
  const { from: name } = await params;
  const from = CAME_FROM.find((f) => f === name);
  if (!from) notFound();
  return goTo(await finish(from, request.nextUrl.searchParams.get("code")));
}
