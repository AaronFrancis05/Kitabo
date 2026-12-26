"use server";

import { redirect } from "next/navigation";
import { authClient } from "../server/auth.ts";
import { landing } from "../server/guard.ts";
import { logProblem } from "../server/log.ts";
import { cameFromResetLink } from "../server/reset-link.ts";
import { paths } from "./paths.ts";
import type { FormState } from "./use-form.ts";
import { words } from "./words.ts";

const { errors } = words;

/** Supabase ends the person's other sessions by itself (V252). */
export async function saveNewPassword(_: FormState, data: FormData): Promise<FormState> {
  if (!(await cameFromResetLink())) redirect(`${paths.reset}?note=old-link`);
  const password = String(data.get("password") ?? "");
  if (!password) return { errors: { password: errors.weak } };

  const { error } = await (await authClient()).updateUser({ password });
  if (!error) redirect(await landing());
  if (error.code === "weak_password") return { errors: { password: errors.weak } };
  if (error.code === "same_password") return { errors: { password: errors.samePassword } };
  if (error.code === "validation_failed" && Buffer.byteLength(password) > 72) return { errors: { password: errors.longPassword } };
  logProblem("new password", { status: error.status, code: error.code });
  if (error.status === 401 || error.status === 403 || error.name === "AuthSessionMissingError") redirect(`${paths.reset}?note=old-link`);
  return { problem: error.status === 429 ? errors.tooMany : errors.busy };
}
