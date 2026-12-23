// B19, B23 · The stored inbound message and the number's link row, one method per definer function, each
// through its service_role wrapper (ADR-0018). Every result is Zod-checked; business_id is only ever read
// back from the row, never sent (SEC-26).
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { WaStoreError } from "../store.ts";
import { STATES } from "./machine.ts";

const Uuid = z.string().uuid();

/** The fields of the link row (`wa_ob_row`) the API reads. */
export const OnboardingRow = z.object({
  state: z.enum(STATES),
  business_id: Uuid.nullable(),
});
export type OnboardingRow = z.infer<typeof OnboardingRow>;

/** The inbound row as `wa_inbound_get` returns it. */
export const InboundRow = z.object({
  id: Uuid,
  wa_message_id: z.string().min(1),
  wa_user_id: z.string().min(1),
  type: z.string().min(1),
  sent_at: z.string().nullable(),
  payload: z.unknown(),
  status: z.enum(["received", "parked", "processed", "failed"]),
});
export type InboundRow = z.infer<typeof InboundRow>;

export interface OnboardingStore {
  inboundGet(id: string): Promise<InboundRow | null>;
  inboundSetStatus(id: string, status: "processed" | "parked" | "failed"): Promise<boolean>;
  /** Drops the message's text and media fields and marks it processed, in one statement. False when it was already final. */
  discard(id: string): Promise<boolean>;
  /** The number's link row, or null. */
  get(waUserId: string): Promise<OnboardingRow | null>;
  /** True at most once per 24 h for a number that isn't connected, and records it: the signup link may go out. */
  signupReplyDue(waUserId: string): Promise<boolean>;
}

export function createOnboardingStore(db: SupabaseClient): OnboardingStore {
  async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new WaStoreError(fn, error.code ?? null);
    return data;
  }
  async function read<T>(fn: string, args: Record<string, unknown>, shape: z.ZodType<T>): Promise<T> {
    const parsed = shape.safeParse(await call(fn, args));
    if (!parsed.success) throw new WaStoreError(fn, "shape");
    return parsed.data;
  }

  return {
    inboundGet: (id) => read("wa_inbound_get", { p_id: id }, InboundRow.nullable()),
    async inboundSetStatus(id, status) {
      return (await call("wa_inbound_set_status", { p_id: id, p_status: status })) === true;
    },
    discard: (id) => read("wa_inbound_discard", { p_inbound_id: id }, z.boolean()),
    get: (waUserId) => read("wa_onboarding_get", { p_wa_user_id: waUserId }, OnboardingRow.nullable()),
    signupReplyDue: (waUserId) => read("wa_unknown_reply_due", { p_wa_user_id: waUserId }, z.boolean()),
  };
}
