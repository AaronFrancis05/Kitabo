// B19 · The wa.ingest handler (plan Design "Flow", D3, D9, D10). For one stored inbound message:
// load it and the contact's onboarding row → decide (pure machine) → for agree, make sure the
// Auth user exists → apply the step compare-and-set → send the replies with fixed keys → mark the
// inbound row. Safe to run twice (invariant 8): a retry gets `replay` from the store and re-sends
// the same replies under the same keys, which the outbound log turns into `already_sent`.
import type { Logger } from "../../../log.ts";
import type { AuthAdmin } from "../../auth/admin.ts";
import { tryClaim, type ClaimDeps, type ClaimOutcome } from "../../auth/wa-signin-claim.ts";
import { inboundAfter, routeUpload, type UploadDeps, type UploadOutcome } from "../../books/ingest.ts";
import type { JobRef } from "../../books/jobs.ts";
import { defineJob, type JobDefinition, WA_INGEST } from "../../jobs/registry.ts";
import { sendButtons, sendText, type SendDeps, type SendResult } from "../send.ts";
import { BUTTON, type Input, toInput } from "./input.ts";
import { decide, phoneTakenReplies, type Reply, replayView, type RowView } from "./machine.ts";
import type { CopyContext } from "./strings.ts";
import type { InboundRow, OnboardingRow, OnboardingStore } from "./store.ts";
import { z } from "zod";

export interface IngestDeps {
  store: OnboardingStore;
  auth: AuthAdmin;
  send: SendDeps<"sendText" | "sendButtons">;
  copy: CopyContext;
  consentVersion: string;
  /** B20: books uploads from contacts in first_upload/active. Without it, B19 parks them. */
  uploads?: UploadDeps;
  /** B23 D5: the web sign-in claim, tried first. Without it, a code is just text. */
  signin?: ClaimDeps;
}

const hasUploads = (d: IngestDeps): d is IngestDeps & { uploads: UploadDeps } => d.uploads !== undefined;

export type IngestOutcome =
  | { outcome: "missing" }
  | ClaimOutcome
  | { outcome: "done_before"; status: InboundRow["status"] }
  | { outcome: "upload"; upload: UploadOutcome["upload"]; inbound: "processed" | "failed" }
  | { outcome: "handled"; step: string; result: "ok" | "replay" | "stale" | "phone_taken" | "none"; sent: number; inbound: "processed" | "parked" };

/** D10: one key per reply of one inbound message. The row id, because wamids may hold `=`. */
export const replyKey = (inboundId: string, n: number) => `ob:${inboundId}:${n}`;

const view = (r: OnboardingRow): RowView => ({ state: r.state, asks: r.asks, has_phone: r.has_phone, wallets_pending: r.wallets_pending });

const isDropped = (payload: unknown) =>
  payload !== null && typeof payload === "object" && (payload as Record<string, unknown>).dropped === true;

/**
 * The input a message was first decided from. A decline drops the message's own body, so on a
 * retry the "No thanks" can only be read off the row: this message moved it to `declined`.
 */
function inputOf(msg: InboundRow, row: OnboardingRow): Input {
  if (isDropped(msg.payload) && row.state === "declined" && row.last_inbound_id === msg.id) return { kind: "button", id: BUTTON.decline };
  return toInput({ type: msg.type, payload: msg.payload });
}

async function sendAll(deps: IngestDeps, to: string, inboundId: string, replies: readonly Reply[], log: Logger): Promise<number> {
  let sent = 0;
  for (const [n, r] of replies.entries()) {
    const key = replyKey(inboundId, n);
    const out: SendResult =
      r.kind === "text" ? await sendText(deps.send, to, r.body, key) : await sendButtons(deps.send, to, r.body, r.buttons, key);
    if (out.result === "outside_window") {
      // The person wrote to us, so this only happens to a job delayed past 24 h. The state
      // already moved; their next message re-asks the question (plan, failure modes).
      log.warn("wa_onboarding_outside_window", { inbound_id: inboundId, reply: n });
      return sent;
    }
    if (out.result === "sent") sent += 1;
  }
  return sent;
}

/**
 * B20 D10: the business an upload goes to, or null while onboarding still owns the message. A message
 * that applied an onboarding step (the bank answer that reached first_upload) is replayed by the
 * machine on a retry, never booked.
 */
function uploadBusiness(row: OnboardingRow | null, msg: InboundRow): string | null {
  if (row === null || row.business_id === null || row.last_inbound_id === msg.id) return null;
  return row.state === "first_upload" || row.state === "active" ? row.business_id : null;
}

async function upload(deps: IngestDeps & { uploads: UploadDeps }, msg: InboundRow, businessId: string, log: Logger, job?: JobRef): Promise<IngestOutcome> {
  const out = await routeUpload(deps.uploads, msg, businessId, log, job);
  const inbound = inboundAfter(out);
  await deps.store.inboundSetStatus(msg.id, inbound);
  return { outcome: "upload", upload: out.upload, inbound };
}

export async function handleIngest(deps: IngestDeps, inboundId: string, log: Logger, job?: JobRef): Promise<IngestOutcome> {
  const msg = await deps.store.inboundGet(inboundId);
  if (msg === null) {
    log.warn("wa_ingest_missing", { inbound_id: inboundId });
    return { outcome: "missing" };
  }
  const wa = msg.wa_user_id;
  // processed/failed are final. parked: held by an earlier run until setup ended; B20 takes it once
  // the contact can upload (D10), and leaves it parked until then.
  if (msg.status !== "received") {
    if (msg.status !== "parked" || !hasUploads(deps)) return { outcome: "done_before", status: msg.status };
    const biz = uploadBusiness(await deps.store.get(wa), msg);
    return biz === null ? { outcome: "done_before", status: msg.status } : upload(deps, msg, biz, log, job);
  }

  // B23 D5: a member's sign-in code is answered here and goes no further (before uploads and onboarding).
  if (deps.signin) {
    const claimed = await tryClaim(deps.signin, msg, log);
    if (claimed !== null) return claimed;
  }

  const existing = await deps.store.get(wa);
  if (hasUploads(deps)) {
    const biz = uploadBusiness(existing, msg);
    if (biz !== null) return upload(deps, msg, biz, log, job);
  }
  const row = existing ?? (await deps.store.start(wa));
  const replaying = row.last_inbound_id === msg.id;
  const input = inputOf(msg, row);
  const decision = decide(replaying ? replayView(row) : view(row), input, deps.copy);
  const { step } = decision;

  // D3: the Auth user id is stored before the call, so a retry repeats the same request.
  if (step.kind === "agree") {
    const uid = await deps.store.authUser(wa);
    if (uid !== null) await deps.auth.ensureWaUser(uid);
  }

  const res = await deps.store.apply(wa, msg.id, step, deps.consentVersion);
  let replies: readonly Reply[] = decision.replies;
  let inbound = decision.inbound;
  const result = res === null ? "none" : res.result;
  if (res !== null) {
    switch (res.result) {
      case "ok":
        break;
      case "replay":
        // Another run of this message got there between our read and the apply.
        if (!replaying && res.row) {
          const again = decide(replayView(res.row), inputOf(msg, res.row), deps.copy);
          replies = again.replies;
          inbound = again.inbound;
        }
        break;
      case "stale":
        replies = [];
        inbound = input.kind === "media" ? "parked" : "processed";
        break;
      case "phone_taken":
        replies = phoneTakenReplies();
        inbound = "processed";
        break;
    }
  }

  const sent = await sendAll(deps, wa, msg.id, replies, log);
  // B20 (s58): setup just ended, so the files B19 held ("I'll read your file once setup is finished")
  // go back on the queue. A retry (replay) queues them again; a row read since is `done_before`.
  let requeued = 0;
  if (step.kind === "bank" && (result === "ok" || result === "replay") && hasUploads(deps)) {
    for (const id of await deps.store.parked(wa)) {
      await deps.uploads.queue.send("ingest", WA_INGEST, { inbound_id: id });
      requeued += 1;
    }
  }
  await deps.store.inboundSetStatus(msg.id, inbound);
  log.info("wa_onboarding_step", { inbound_id: msg.id, step: step.kind, result, replies: replies.length, sent, inbound, requeued });
  return { outcome: "handled", step: step.kind, result, sent, inbound };
}

/** wa.ingest with its handler (registered when the WhatsApp settings exist). */
export function makeWaIngestJob(deps: IngestDeps): JobDefinition {
  return defineJob({
    type: WA_INGEST,
    queue: "ingest",
    payload: z.object({ inbound_id: z.uuid() }).strict(),
    handle: async ({ inbound_id }, ctx) => {
      await handleIngest(deps, inbound_id, ctx.log, { queue: ctx.queue, msgId: ctx.msgId });
    },
  });
}
