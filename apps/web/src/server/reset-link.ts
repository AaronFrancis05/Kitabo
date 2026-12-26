import "server-only";
import { claims } from "./claims.ts";

const FRESH_S = 15 * 60;

/**
 * True for 15 minutes after a reset link (F04 D12): someone holding an unlocked phone can't change
 * the password from an old session. Supabase checks the token when the new password is saved with
 * it, so one that was changed gets nowhere.
 */
export async function cameFromResetLink(): Promise<boolean> {
  const said = await claims();
  return said?.amr.some((a) => a.method === "recovery" && Date.now() / 1000 - a.timestamp <= FRESH_S) ?? false;
}
