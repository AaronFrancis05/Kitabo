// B23 · One Connect database function call, for the web routes and the wa.ingest claim. The answer's
// shape is checked, and an error carries the Postgres code only, never a message or a value (SEC-16).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

export class ConnectStoreError extends Error {
  override name = "ConnectStoreError";
}

export async function connectRpc<T>(db: SupabaseClient, fn: string, args: Record<string, string | boolean>, answer: z.ZodType<T>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new ConnectStoreError(`${fn}: ${error.code ?? "-"}`);
  const parsed = answer.safeParse(data);
  if (!parsed.success) throw new ConnectStoreError(`${fn}: bad shape`);
  return parsed.data;
}

/** A 32-byte hash as PostgREST takes a `bytea`. */
export const bytea = (hash: Buffer) => `\\x${hash.toString("hex")}`;
