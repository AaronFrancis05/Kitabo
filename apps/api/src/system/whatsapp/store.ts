// The database side of WhatsApp: one RPC per webhook delivery (D3) and the send steps (D8).
// Every call goes through a service_role wrapper over a private definer (ADR-0018).
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { StoreBatch } from "./redact.ts";

export class WaStoreError extends Error {
  readonly op: string;
  readonly pgCode: string | null;
  constructor(op: string, pgCode: string | null) {
    super(`whatsapp store: ${op} failed`);
    this.name = "WaStoreError";
    this.op = op;
    this.pgCode = pgCode;
  }
}

export const StoreResult = z.object({
  inserted: z.number().int().nonnegative(),
  duplicate: z.number().int().nonnegative(),
  statuses_applied: z.number().int().nonnegative(),
  statuses_stale: z.number().int().nonnegative(),
  statuses_unmatched: z.number().int().nonnegative(),
});
export type StoreResult = z.infer<typeof StoreResult>;

export type OutboundAction = { action: "send" } | { action: "outside_window" } | { action: "already_sent"; wa_message_id: string };

export interface WaStore {
  storeBatch(batch: StoreBatch): Promise<StoreResult>;
  outboundBegin(key: string, waUserId: string, bodyLen: number): Promise<OutboundAction>;
  outboundFinish(key: string, waMessageId: string): Promise<boolean>;
}

const BeginRow = z.object({ action: z.enum(["send", "outside_window", "already_sent"]), wa_message_id: z.string().nullable() });

export function createWaStore(db: SupabaseClient): WaStore {
  return {
    async storeBatch(batch) {
      const { data, error } = await db.rpc("wa_store_batch", { p: batch });
      if (error) throw new WaStoreError("wa_store_batch", error.code ?? null);
      const parsed = StoreResult.safeParse(data);
      if (!parsed.success) throw new WaStoreError("wa_store_batch", "shape");
      return parsed.data;
    },
    async outboundBegin(key, waUserId, bodyLen) {
      const { data, error } = await db.rpc("wa_outbound_begin", { p_key: key, p_wa_user_id: waUserId, p_body_len: bodyLen });
      if (error) throw new WaStoreError("wa_outbound_begin", error.code ?? null);
      const row = BeginRow.safeParse(Array.isArray(data) ? data[0] : data);
      if (!row.success) throw new WaStoreError("wa_outbound_begin", "shape");
      if (row.data.action === "already_sent") {
        if (!row.data.wa_message_id) throw new WaStoreError("wa_outbound_begin", "shape");
        return { action: "already_sent", wa_message_id: row.data.wa_message_id };
      }
      return { action: row.data.action };
    },
    async outboundFinish(key, waMessageId) {
      const { data, error } = await db.rpc("wa_outbound_finish", { p_key: key, p_wa_message_id: waMessageId });
      if (error) throw new WaStoreError("wa_outbound_finish", error.code ?? null);
      return data === true;
    },
  };
}
