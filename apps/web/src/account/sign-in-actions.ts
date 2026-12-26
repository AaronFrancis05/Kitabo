"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { authClient, replacedSession } from "../server/auth.ts";
import { waitFor } from "../server/email-cookie.ts";
import { landing } from "../server/guard.ts";
import { paths, returnTo } from "./paths.ts";

const Tokens = z.object({ access_token: z.string().max(8000), refresh_token: z.string().max(500) });

/**
 * Takes the session the browser got for a password (ADR-0054). Supabase checks it first; one that was
 * made up or changed is neither kept nor allowed to end the session that is there. Returns only when it failed.
 */
export async function acceptSession(tokens: unknown, next: unknown): Promise<void> {
  const given = Tokens.safeParse(tokens);
  if (!given.success) return;
  const old = await replacedSession();
  const { error } = await (await authClient()).setSession(given.data);
  if (error) return;
  await old.end();
  redirect(returnTo(next) ?? (await landing()));
}

/** Right password, but the email was never confirmed. */
export async function waitForEmail(email: unknown): Promise<void> {
  const address = z.email().max(254).safeParse(email);
  if (!address.success) return;
  await waitFor({ email: address.data, for: "signup", sentAt: 0 });
  redirect(paths.checkEmail);
}
