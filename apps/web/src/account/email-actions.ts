"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { authClient } from "../server/auth.ts";
import { waitFor, waitingFor } from "../server/email-cookie.ts";
import { logProblem } from "../server/log.ts";
import { callbackUrl } from "../server/redirects.ts";
import { paths } from "./paths.ts";
import type { FormState } from "./use-form.ts";
import { words } from "./words.ts";

// Everything here that sends an email. No answer tells whether the address has an account (F04 D9).

const Email = z.string().trim().pipe(z.email().max(254));
const { errors } = words;

type AuthError = { code?: string; status?: number; message: string };

/** Undefined when it was sent, or when one went out moments ago. */
function emailProblem(what: string, error: AuthError | null): string | undefined {
  if (!error) return undefined;
  if (error.code === "over_email_send_rate_limit") {
    if (/after \d+ second/.test(error.message)) return undefined; // Supabase's pause for one address, which only an account has
    logProblem(what, error);
    return errors.noMail;
  }
  logProblem(what, error);
  return error.status === 429 ? errors.tooMany : errors.busy;
}

export async function createAccount(_: FormState, data: FormData): Promise<FormState> {
  const typed = String(data.get("email") ?? "");
  const password = String(data.get("password") ?? "");
  const email = Email.safeParse(typed);
  const values = { email: typed };
  if (!email.success) return { values, errors: { email: errors.email } };
  if (!password) return { values, errors: { password: errors.weak } };

  const { error } = await (await authClient()).signUp({ email: email.data, password, options: { emailRedirectTo: await callbackUrl("signup") } });
  if (error?.code === "weak_password") return { values, errors: { password: errors.weak } };
  if (error?.code === "validation_failed" && Buffer.byteLength(password) > 72) return { values, errors: { password: errors.longPassword } };
  if (error?.code === "email_address_invalid" || error?.code === "validation_failed") return { values, errors: { email: errors.email } };
  const problem = emailProblem("sign up", error);
  if (problem) return { values, problem };

  await waitFor({ email: email.data, for: "signup", sentAt: Date.now() });
  redirect(paths.checkEmail);
}

const PAUSE_MS = 60_000; // Supabase's own pause between two emails to one address

/** "Send the link again". The pause is ours, so it is the same for an address without an account. */
export async function sendAgain(): Promise<FormState> {
  const waiting = await waitingFor();
  if (!waiting) redirect(paths.signUp);
  if (Date.now() - waiting.sentAt < PAUSE_MS) return { problem: errors.waitAMinute };

  const auth = await authClient();
  const { error } = waiting.for === "signup"
    ? await auth.resend({ type: "signup", email: waiting.email, options: { emailRedirectTo: await callbackUrl("signup") } })
    : await auth.resetPasswordForEmail(waiting.email, { redirectTo: await callbackUrl("reset") });
  const problem = emailProblem("send again", error);
  if (problem) return { problem };
  await waitFor({ ...waiting, sentAt: Date.now() });
  return { done: words.sentAgain };
}

export async function askForReset(_: FormState, data: FormData): Promise<FormState> {
  const typed = String(data.get("email") ?? "");
  const email = Email.safeParse(typed);
  const values = { email: typed };
  if (!email.success) return { values, errors: { email: errors.email } };
  const { error } = await (await authClient()).resetPasswordForEmail(email.data, { redirectTo: await callbackUrl("reset") });
  const problem = emailProblem("reset", error);
  if (problem) return { values, problem };
  await waitFor({ email: email.data, for: "reset", sentAt: Date.now() });
  redirect(paths.checkEmail);
}
