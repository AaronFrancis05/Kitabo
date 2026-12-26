import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { readSession } from "./session-cookie.ts";

const Claims = z.object({ email: z.string().optional(), amr: z.array(z.object({ method: z.string(), timestamp: z.number() })).default([]) });
export type Claims = z.infer<typeof Claims>;

/**
 * What the session's token says about the person, unchecked: use it for words on their own screen,
 * or before Supabase or the API checks the same token. Never to decide what someone may see.
 */
export async function claims(): Promise<Claims | null> {
  const session = await readSession((await cookies()).getAll());
  try {
    return Claims.parse(JSON.parse(Buffer.from(session?.access_token.split(".")[1] ?? "", "base64url").toString()));
  } catch {
    return null;
  }
}
