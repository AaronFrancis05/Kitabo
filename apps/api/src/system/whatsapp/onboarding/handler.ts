// B19, B20, B23 · The wa.ingest handler. For one stored inbound message: a Connect code or its Yes/No tap
// is answered first (connect/claim.ts); a connected number's message goes to the books; anything else is
// from an unknown number, so it is dropped unread and at most answered with the signup link (ADR-0023 §5).
// Safe to run twice (invariant 8): a handled message is `processed`, and every reply has one key.
import { z } from "zod";
import type { Logger } from "../../../log.ts";
import { inboundAfter, routeUpload, type UploadDeps, type UploadOutcome } from "../../books/ingest.ts";
import type { JobRef } from "../../books/jobs.ts";
import { MAX_READS } from "../../jobs/backoff.ts";
import { defineJob, type JobDefinition, WA_INGEST } from "../../jobs/registry.ts";
import { type ConnectDeps, type ConnectOutcome, tryConnect } from "../connect/claim.ts";
import { sendText, type SendDeps } from "../send.ts";
import { senderOf } from "./machine.ts";
import type { InboundRow, OnboardingStore } from "./store.ts";
import { signupReply } from "./strings.ts";

export interface IngestDeps {
  store: OnboardingStore;
  send: SendDeps<"sendText" | "sendButtons">;
  /** The web's signup page, for numbers with no account. */
  signupUrl: string;
  /** B20: books a connected number's messages. Without it they are kept, marked `parked`. */
  uploads?: UploadDeps;
  /** B23: Connect codes and their Yes/No taps, tried first. Without it, a code is just text. */
  connect?: ConnectDeps;
}

/** The job a message came in on. `lastRead`: a failure now dead-letters it. */
export type IngestJobRef = JobRef & { lastRead?: boolean };

export type IngestOutcome =
  | { outcome: "missing" }
  | ConnectOutcome
  | { outcome: "done_before"; status: InboundRow["status"] }
  | { outcome: "upload"; upload: UploadOutcome["upload"]; inbound: "processed" | "failed" }
  | { outcome: "parked" }
  | { outcome: "unknown"; link_sent: boolean };

/** One reply key per inbound message. The row id, because wamids may hold `=`. */
export const signupReplyKey = (inboundId: string) => `su:${inboundId}`;

/**
 * A number that isn't connected. The content goes first, before anything can fail, and its media is never
 * asked for (SEC-03, invariant 12). From then on the message is processed, so a retry could not send the
 * reply either: a failed send is logged, not thrown, and the next link is due 24 hours later.
 */
async function unknownSender(deps: IngestDeps, msg: InboundRow, log: Logger): Promise<IngestOutcome> {
  await deps.store.discard(msg.id);
  let linkSent = false;
  try {
    if (await deps.store.signupReplyDue(msg.wa_user_id)) {
      const out = await sendText(deps.send, msg.wa_user_id, signupReply(deps.signupUrl), signupReplyKey(msg.id));
      linkSent = out.result === "sent";
      if (out.result === "outside_window") log.warn("wa_unknown_outside_window", { inbound_id: msg.id });
    }
  } catch (err) {
    log.warn("wa_unknown_reply_failed", { inbound_id: msg.id, error: err instanceof Error ? err.name : "unknown" });
  }
  log.info("wa_unknown_sender", { inbound_id: msg.id, type: msg.type, link_sent: linkSent });
  return { outcome: "unknown", link_sent: linkSent };
}

export async function handleIngest(deps: IngestDeps, inboundId: string, log: Logger, job?: IngestJobRef): Promise<IngestOutcome> {
  const msg = await deps.store.inboundGet(inboundId);
  if (msg === null) {
    log.warn("wa_ingest_missing", { inbound_id: inboundId });
    return { outcome: "missing" };
  }
  // processed and failed are final; a parked message may be queued again once the books are wired.
  if (msg.status === "processed" || msg.status === "failed") return { outcome: "done_before", status: msg.status };

  if (deps.connect) {
    const connect = await tryConnect(deps.connect, msg, log, job?.lastRead);
    if (connect !== null) return connect;
  }

  // SEC-26: the shop comes from the number's own link row, never from the message.
  const sender = senderOf(await deps.store.get(msg.wa_user_id));
  if (sender.kind === "unknown") return unknownSender(deps, msg, log);

  if (deps.uploads === undefined) {
    if (msg.status === "parked") return { outcome: "done_before", status: msg.status };
    await deps.store.inboundSetStatus(msg.id, "parked");
    log.warn("wa_ingest_parked", { inbound_id: msg.id, type: msg.type });
    return { outcome: "parked" };
  }
  const out = await routeUpload(deps.uploads, msg, sender.businessId, log, job);
  const inbound = inboundAfter(out);
  await deps.store.inboundSetStatus(msg.id, inbound);
  return { outcome: "upload", upload: out.upload, inbound };
}

/** wa.ingest with its handler (registered when the WhatsApp settings exist). */
export function makeWaIngestJob(deps: IngestDeps): JobDefinition {
  return defineJob({
    type: WA_INGEST,
    queue: "ingest",
    payload: z.object({ inbound_id: z.uuid() }).strict(),
    handle: async ({ inbound_id }, ctx) => {
      await handleIngest(deps, inbound_id, ctx.log, { queue: ctx.queue, msgId: ctx.msgId, lastRead: ctx.readCt >= MAX_READS });
    },
  });
}
