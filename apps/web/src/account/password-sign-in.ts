import { AuthClient } from "@supabase/auth-js";

export type AuthAddress = { url: string; key: string };
type Answer = { ok: true; tokens: { access_token: string; refresh_token: string } } | { ok: false; why: "wrong" | "unconfirmed" | "tooMany" | "offline" | "busy" };

/**
 * Sends the password straight to Supabase, so each person's wrong tries count against their own
 * connection and not our server's (ADR-0054). The session is kept nowhere here: the caller hands it
 * to our server at once. 25 KB, so the form loads this file when someone starts to use it.
 */
export async function signInWithPassword({ url, key }: AuthAddress, email: string, password: string): Promise<Answer> {
  const auth = new AuthClient({ url: `${url}/auth/v1`, headers: { apikey: key }, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
  const { data, error } = await auth.signInWithPassword({ email, password });
  if (data.session) return { ok: true, tokens: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } };
  if (error?.code === "invalid_credentials" || error?.code === "validation_failed") return { ok: false, why: "wrong" };
  if (error?.code === "email_not_confirmed") return { ok: false, why: "unconfirmed" };
  if (error?.status === 429) return { ok: false, why: "tooMany" };
  return { ok: false, why: error?.name === "AuthRetryableFetchError" && !error.status ? "offline" : "busy" };
}
