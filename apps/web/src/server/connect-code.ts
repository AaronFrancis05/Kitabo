import "server-only";
import { ConnectStartResponse } from "@kitabo/contracts";
import { cookies } from "next/headers";
import { paths } from "../account/paths.ts";
import { type ApiFailure, callApi } from "./api.ts";
import { COOKIE } from "./session-cookie.ts";

const NAME = "kitabo-connect";

/**
 * The live connect code, kept for its 10 minutes in a cookie that no script can read and that only
 * /connect is sent (F04 D10). Phones drop the page while the owner is in WhatsApp, and a new code
 * would cancel the one they just sent. The database holds only its hash.
 */
export async function liveCode(): Promise<ConnectStartResponse | null> {
  try {
    return ConnectStartResponse.parse(JSON.parse((await cookies()).get(NAME)?.value ?? ""));
  } catch {
    return null;
  }
}

/** Asks for a new code, which ends the one before it. Returns what went wrong, or nothing. */
export async function getCode(business_id: string): Promise<ApiFailure | undefined> {
  const answer = await callApi("/v1/whatsapp/connect", ConnectStartResponse, { method: "POST", body: { business_id } });
  if (!answer.ok) return answer.code;
  // Kept a little past its end, so a reload can still say that it ran out.
  const maxAge = Math.ceil((Date.parse(answer.data.expires_at) - Date.now()) / 1000) + 10 * 60;
  (await cookies()).set(NAME, JSON.stringify(answer.data), { ...COOKIE, path: paths.connect, maxAge });
  return undefined;
}
