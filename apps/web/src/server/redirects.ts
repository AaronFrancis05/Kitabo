import "server-only";
import { headers } from "next/headers";
import { type CameFrom, paths } from "../account/paths.ts";

/**
 * Where Supabase sends the person back to. The address comes from the request, so previews and
 * localhost work; Supabase follows it only when its own list of addresses has it.
 */
export async function callbackUrl(from: CameFrom): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto")?.split(",")[0] ?? "https";
  return `${proto}://${host}${paths.callback}/${from}`;
}

/** An answer that also sets a session. A cache that kept it would hand one person's session to the next (D7). */
export const goTo = (address: string) => new Response(null, { status: 303, headers: { Location: address, "Cache-Control": "private, no-store" } });
