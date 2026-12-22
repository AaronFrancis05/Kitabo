// B23 D5 · The sign-in claim, run first in wa.ingest (ADR-0022 §2–3). A text that is a sign-in code,
// from a contact who finished onboarding (a member), gets exactly one reply: the link, or the uniform
// failure text. Anything else (no code, an unknown sender, a contact still onboarding) returns null
// and the message goes through normal handling untouched (SEC-21).
//
// Safe to run twice (invariant 8): the link token is derived from the inbound id, so a re-run
// recomputes the same token, web_signin_claim answers true again for the same link hash, and the reply
// carries the same body under the same key. The message's body (it holds the code) is dropped together
// with marking it processed, so a run that got that far is never repeated (invariant 12).
import { createHmac } from "node:crypto";
import type { Logger } from "../../log.ts";
import { LIMITS, rateKey } from "../../limits.ts";
import { sendText, type SendDeps } from "../whatsapp/send.ts";
import { toInput } from "../whatsapp/onboarding/input.ts";
import type { InboundRow, OnboardingStore } from "../whatsapp/onboarding/store.ts";
import type { WebSigninStore } from "./wa-signin-routes.ts";
import { LINK_TTL_S, failReply, linkReply, linkUrl, parseCode, sha256 } from "./wa-signin.ts";

export interface ClaimDeps {
  onboarding: Pick<OnboardingStore, "get" | "authUser">;
  signin: Pick<WebSigninStore, "claim">;
  /** wa_inbound_finish_signin: drop the body, mark processed. */
  finish(inboundId: string): Promise<boolean>;
  rateLimitHit(keyHash: string, limit: number, windowS: number): Promise<{ allowed: boolean; retryAfterS: number }>;
  rateKeySecret: string;
  /** The link token for one inbound message: secret, and the same on every run (see linkTokenFrom). */
  linkToken(inboundId: string): string;
  webOrigin: string;
  send: SendDeps<"sendText">;
  now: () => number;
}

export type ClaimOutcome = { outcome: "signin"; result: "linked" | "failed"; sent: boolean };

/** One reply key per inbound message. */
export const signinReplyKey = (inboundId: string) => `signin:${inboundId}`;

/**
 * HMAC(key, inbound id) as base64url. Keyed by the Supabase secret key: whoever holds that can mint
 * any session already, so deriving from it adds no new power, and nothing new to store.
 */
export const linkTokenFrom = (key: string) => (inboundId: string) =>
  createHmac("sha256", key).update(`kitabo.wa-signin.link-token\0${inboundId}`).digest("base64url");

/** Null: not a sign-in message from a member; handle it normally. */
export async function tryClaim(deps: ClaimDeps, msg: InboundRow, log: Logger): Promise<ClaimOutcome | null> {
  if (msg.status !== "received") return null;
  const input = toInput({ type: msg.type, payload: msg.payload });
  if (input.kind !== "text") return null;
  const code = parseCode(input.text);
  if (code === null) return null;

  // A member: a contact who finished onboarding, so it has a business and an Auth user (ADR-0018).
  const row = await deps.onboarding.get(msg.wa_user_id);
  if (row === null || row.business_id === null || (row.state !== "first_upload" && row.state !== "active")) return null;
  const userId = await deps.onboarding.authUser(msg.wa_user_id);
  if (userId === null) return null;

  let linked = false;
  let token = "";
  const budget = await deps.rateLimitHit(await rateKey(deps.rateKeySecret, "signin-link", userId), LIMITS.signinLink.limit, LIMITS.signinLink.windowS);
  if (budget.allowed) {
    token = deps.linkToken(msg.id);
    linked = await deps.signin.claim(sha256("code", code), userId, sha256("link", token), new Date(deps.now() + LINK_TTL_S * 1000));
  }
  const body = linked ? linkReply(linkUrl(deps.webOrigin, token)) : failReply;
  const out = await sendText(deps.send, msg.wa_user_id, body, signinReplyKey(msg.id));
  if (out.result === "outside_window") log.warn("wa_signin_outside_window", { inbound_id: msg.id });
  await deps.finish(msg.id);
  // Never the code, the token or the reason: one uniform outcome for the log too (ADR-0022 §3).
  log.info("wa_signin_claim", { inbound_id: msg.id, result: linked ? "linked" : "failed" });
  return { outcome: "signin", result: linked ? "linked" : "failed", sent: out.result === "sent" };
}
