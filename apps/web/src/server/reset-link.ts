import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { readSession } from "./session-cookie.ts";

const FRESH_S = 15 * 60;
const Claims = z.object({ amr: z.array(z.object({ method: z.string(), timestamp: z.number() })) });

/**
 * True for 15 minutes after a reset link (F04 D12): someone holding an unlocked phone can't change
 * the password from an old session. The token isn't checked here. Supabase checks it when the new
 * password is saved with it, so one that was changed gets nowhere.
 */
export async function cameFromResetLink(): Promise<boolean> {
  const session = await readSession((await cookies()).getAll());
  try {
    const claims = Claims.parse(JSON.parse(Buffer.from(session?.access_token.split(".")[1] ?? "", "base64url").toString()));
    return claims.amr.some((a) => a.method === "recovery" && Date.now() / 1000 - a.timestamp <= FRESH_S);
  } catch {
    return false;
  }
}
