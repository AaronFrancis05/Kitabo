import "server-only";
import { type ConnectStatus, ConnectStatusResponse } from "@kitabo/contracts";
import { type ApiFailure, callApi } from "../server/api.ts";
import { liveCode } from "../server/connect-code.ts";

export type LiveCode = { id: string; code: string; url: string; left: number };
export type Connection = { status: ConnectStatus; code: LiveCode };

/**
 * The code this browser holds, and how far it has come. `left` is in seconds and counted here,
 * because a phone's clock can be wrong. Null when there is no code.
 */
export async function connection(): Promise<Connection | { failed: ApiFailure; code: LiveCode } | null> {
  const live = await liveCode();
  if (!live) return null;
  const left = Math.max(0, Math.round((Date.parse(live.expires_at) - Date.now()) / 1000));
  const code = { id: live.connect_id, code: live.code, url: live.wa_me_url, left };
  const answer = await callApi(`/v1/whatsapp/connect/${live.connect_id}`, ConnectStatusResponse);
  if (!answer.ok) return { failed: answer.code, code };
  return { status: answer.data.status === "waiting" && left === 0 ? "expired" : answer.data.status, code };
}
