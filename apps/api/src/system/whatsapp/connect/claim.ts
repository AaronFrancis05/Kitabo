// B23 · Connect WhatsApp, the phone's side (ADR-0023 §4), run first in wa.ingest. A text holding a code
// gets the Yes/No question, or one line saying why not; a tap on that question links the number or
// doesn't. Anything else returns null and goes on to normal handling, untouched.
//
// The person and the shop come from the code row, never from the message (invariant 1), and the
// database counts a tap only from the number that sent the code (SEC-19).
//
// Safe to run twice (invariant 8): one reply key per inbound message, and the claim and the decision
// answer a repeat the same way. The message is dropped and marked processed in one statement after the
// reply (invariant 12). If every retry fails it is dropped all the same, so a code is never kept.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { LIMITS, rateKey } from "../../../limits.ts";
import type { Logger } from "../../../log.ts";
import type { RateLimitHit } from "../../../middleware/rate-limit.ts";
import type { AuthAdmin } from "../../auth/admin.ts";
import { senderOf } from "../onboarding/machine.ts";
import type { InboundRow, OnboardingStore } from "../onboarding/store.ts";
import { sendButtons, sendText, type SendDeps, type SendResult } from "../send.ts";
import { confirmButtons, confirmReply, maskEmail, parseCode, parseTap, REPLIES, saysConnect, sha256 } from "./code.ts";
import { bytea, connectRpc, ConnectStoreError } from "./rpc.ts";

const ClaimAnswer = z.discriminatedUnion("result", [
  z.object({ result: z.literal("confirm"), id: z.uuid(), user_id: z.uuid(), business_id: z.uuid() }),
  z.object({ result: z.enum(["already_same", "already_other", "invalid"]) }),
]);
export type ClaimResult = z.infer<typeof ClaimAnswer>;
const DecideAnswer = z.object({ result: z.enum(["connected", "declined", "invalid", "already_other"]) });
export type DecideResult = z.infer<typeof DecideAnswer>["result"];

/** The database side. Every `waUserId` must be the sender of a verified, stored message. */
export interface ClaimStore {
  claim(codeHash: Buffer, waUserId: string): Promise<ClaimResult>;
  decide(connectId: string, waUserId: string, yes: boolean): Promise<DecideResult>;
  shopName(businessId: string): Promise<string>;
  /** Drops the message's content and marks it processed. */
  discard(inboundId: string): Promise<boolean>;
}

export function createClaimStore(db: SupabaseClient): ClaimStore {
  return {
    claim: (codeHash, waUserId) => connectRpc(db, "wa_connect_claim", { p_code_hash: bytea(codeHash), p_wa_user_id: waUserId }, ClaimAnswer),
    decide: async (connectId, waUserId, yes) =>
      (await connectRpc(db, "wa_connect_decide", { p_id: connectId, p_wa_user_id: waUserId, p_yes: yes }, DecideAnswer)).result,
    async shopName(businessId) {
      const { data, error } = await db.from("businesses").select("name").eq("id", businessId).single();
      if (error) throw new ConnectStoreError(`businesses: ${error.code ?? "-"}`);
      return z.object({ name: z.string().min(1) }).parse(data).name;
    },
    discard: (inboundId) => connectRpc(db, "wa_inbound_discard", { p_inbound_id: inboundId }, z.boolean()),
  };
}

export interface ConnectDeps {
  store: ClaimStore;
  auth: Pick<AuthAdmin, "emailOf">;
  onboarding: Pick<OnboardingStore, "get">;
  send: SendDeps<"sendText" | "sendButtons">;
  /** rate_limit_hit through the system client. */
  rateLimitHit: RateLimitHit;
  rateKeySecret: string;
}

/** `quiet`: a failed code past the hourly limit, dropped with no reply. `still_connected`: No tapped after Yes. */
export type ConnectOutcome = {
  outcome: "connect";
  result: ClaimResult["result"] | DecideResult | "still_connected" | "quiet";
  sent: boolean;
};

/** One reply key per inbound message. */
export const connectReplyKey = (inboundId: string) => `cx:${inboundId}`;

type Ask = { kind: "code"; code: string; bare: boolean } | { kind: "tap"; connectId: string; yes: boolean };

const TextPayload = z.object({ text: z.object({ body: z.string() }) });
const TapPayload = z.object({ interactive: z.object({ button_reply: z.object({ id: z.string() }) }) });

/** The code or the tap in a stored message, or null. The message is untrusted: nothing else in it is read (invariant 10). */
function askOf(msg: InboundRow): Ask | null {
  if (msg.type === "text") {
    const p = TextPayload.safeParse(msg.payload);
    const code = p.success ? parseCode(p.data.text.body) : null;
    return p.success && code !== null ? { kind: "code", code, bare: !saysConnect(p.data.text.body) } : null;
  }
  if (msg.type === "interactive") {
    const p = TapPayload.safeParse(msg.payload);
    const tap = p.success ? parseTap(p.data.interactive.button_reply.id) : null;
    return tap && { kind: "tap", ...tap };
  }
  return null;
}

/** Whether this number is linked to a shop now. */
async function isConnected(deps: ConnectDeps, wa: string): Promise<boolean> {
  return senderOf(await deps.onboarding.get(wa)).kind === "connected";
}

/** Null: nothing to do with Connect; handle the message normally. `lastRead`: the job won't be retried. */
export async function tryConnect(deps: ConnectDeps, msg: InboundRow, log: Logger, lastRead = false): Promise<ConnectOutcome | null> {
  if (msg.status !== "received") return null;
  const ask = askOf(msg);
  if (ask === null) return null;
  const wa = msg.wa_user_id;
  const key = connectReplyKey(msg.id);

  /** On the last read: tell the person and drop the message, then fail the job as usual. */
  const orGiveUp = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (lastRead) {
        const failed = (step: string) => (e: unknown) => log.warn("wa_connect_give_up_failed", { inbound_id: msg.id, step, error: e instanceof Error ? e.name : "unknown" });
        await sendText(deps.send, wa, REPLIES.trouble, key).catch(failed("send"));
        await deps.store.discard(msg.id).catch(failed("discard"));
      }
      throw err;
    }
  };
  const finish = async (result: ConnectOutcome["result"], out: SendResult | null): Promise<ConnectOutcome> => {
    if (out?.result === "outside_window") log.warn("wa_connect_outside_window", { inbound_id: msg.id });
    await deps.store.discard(msg.id);
    log.info("wa_connect", { inbound_id: msg.id, ask: ask.kind, result });
    return { outcome: "connect", result, sent: out?.result === "sent" };
  };

  if (ask.kind === "tap") {
    return orGiveUp(async () => {
      const decided = await deps.store.decide(ask.connectId, wa, ask.yes);
      // "That code didn't work" would let the person think their No undid the link.
      const result = decided === "invalid" && !ask.yes && (await isConnected(deps, wa)) ? "still_connected" : decided;
      return finish(result, await sendText(deps.send, wa, REPLIES[result], key));
    });
  }

  const claim = () => deps.store.claim(sha256("code", ask.code), wa);
  // Until a bare code is known to be one, it may be a book entry: never dropped on a failure.
  const claimed = ask.bare ? await claim() : await orGiveUp(claim);
  if (claimed.result === "invalid" && ask.bare) {
    if (await isConnected(deps, wa)) return null; // "Soap 5000" from a shop
  }

  return orGiveUp(async () => {
    if (claimed.result === "confirm") {
      const [email, shop] = await Promise.all([deps.auth.emailOf(claimed.user_id), deps.store.shopName(claimed.business_id)]);
      const body = confirmReply(maskEmail(email), shop);
      return finish("confirm", await sendButtons(deps.send, wa, body, confirmButtons(claimed.id), key));
    }
    if (claimed.result === "invalid") {
      // A retry after a failed send counts again: stricter, never looser.
      const budget = await deps.rateLimitHit(await rateKey(deps.rateKeySecret, "wa-connect-fail", wa), LIMITS.connectFail.limit, LIMITS.connectFail.windowS);
      if (!budget.allowed) return finish("quiet", null);
    }
    return finish(claimed.result, await sendText(deps.send, wa, REPLIES[claimed.result], key));
  });
}
