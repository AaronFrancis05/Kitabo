import "server-only";
import { ErrorResponse, type ErrorCode } from "@kitabo/contracts";
import { cookies, headers } from "next/headers";
import type { z } from "zod";
import { webEnv } from "./env.ts";
import { kindOf, logProblem } from "./log.ts";
import { readSession } from "./session-cookie.ts";

const TIMEOUT_MS = 10_000;

/** `signed_out`: nobody is. `unavailable`: the API or Supabase can't be reached, or answers nonsense. */
export type ApiFailure = Exclude<ErrorCode, "unauthorized"> | "signed_out" | "unavailable";
export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: ApiFailure };

type Call = { method?: "GET" | "POST" | "DELETE"; body?: unknown };

/**
 * On Vercel each request brings a short-lived pass that says which project is calling. The API's previews sit
 * behind Vercel's login and let the web's previews in with it (V258), so no key is stored here. Elsewhere there
 * is none. It opens Vercel's door only: who the person is still comes from their own token.
 */
async function vercelPass(): Promise<Record<string, string>> {
  const pass = (await headers()).get("x-vercel-oidc-token");
  return pass ? { "x-vercel-trusted-oidc-idp-token": pass } : {};
}

/** Calls the API as the signed-in person (ADR-0054). It never throws: every caller has to handle a failure. */
export async function callApi<T extends z.ZodType>(path: `/v1/${string}`, answer: T, { method = "GET", body }: Call = {}): Promise<ApiResult<z.infer<T>>> {
  const session = await readSession((await cookies()).getAll());
  if (!session) return { ok: false, code: "signed_out" };
  // The proxy couldn't renew it just now. The person is still signed in; they try again in a minute (D6).
  if (session.expires_at * 1000 <= Date.now()) return { ok: false, code: "unavailable" };

  try {
    const response = await fetch(webEnv().NEXT_PUBLIC_API_URL.replace(/\/$/, "") + path, {
      method,
      headers: { ...(await vercelPass()), Authorization: `Bearer ${session.access_token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json: unknown = await response.json();
    if (response.ok) {
      const parsed = answer.safeParse(json);
      if (parsed.success) return { ok: true, data: parsed.data };
      logProblem("api answer", { status: response.status, code: "bad_shape", request_id: response.headers.get("x-request-id") ?? undefined });
      return { ok: false, code: "unavailable" };
    }
    const refused = ErrorResponse.safeParse(json);
    if (!refused.success) {
      logProblem("api answer", { status: response.status, code: "bad_shape" });
      return { ok: false, code: "unavailable" };
    }
    const { code, request_id } = refused.data;
    if (response.status >= 500) logProblem("api answer", { status: response.status, code, request_id });
    return { ok: false, code: code === "unauthorized" ? "signed_out" : code };
  } catch (error) {
    logProblem("api call", { code: kindOf(error) });
    return { ok: false, code: "unavailable" };
  }
}
