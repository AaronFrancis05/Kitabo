"use client";

import { Button } from "../ui/button.tsx";
import { TextField } from "../ui/text-field.tsx";
import { Stack } from "./account-page.tsx";
import { FormError } from "./form-error.tsx";
import { PasswordField } from "./password-field.tsx";
import type { AuthAddress } from "./password-sign-in.ts";
import { paths, type ReturnTo } from "./paths.ts";
import { acceptSession, waitForEmail } from "./sign-in-actions.ts";
import { type FormState, useForm } from "./use-form.ts";
import { words } from "./words.ts";

const load = () => import("./password-sign-in.ts");

export function SignInForm({ auth, next }: { auth: AuthAddress; next?: ReturnTo }) {
  // Runs in the browser: the password goes to Supabase and not to our server (ADR-0054).
  const { state, pending, form } = useForm(async (_, data): Promise<FormState> => {
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    const values = { email };
    if (!email.includes("@")) return { values, errors: { email: words.errors.email } };
    if (!password) return { values, errors: { password: words.errors.noPassword } };

    const answer = await (await load()).signInWithPassword(auth, email, password);
    if (answer.ok) await acceptSession(answer.tokens, next); // leaves this page, unless it failed
    else if (answer.why === "unconfirmed") await waitForEmail(email); // the same
    else if (answer.why === "wrong") return { values, errors: { password: words.errors.wrong } };
    else return { values, problem: words.errors[answer.why] };
    return { values, problem: words.errors.busy };
  });

  // `form.action` is for a tap before this code has loaded: React holds it back and sends it
  // afterwards, so the browser never puts the password in an address.
  return (
    <form {...form} onFocus={() => void load().catch(() => undefined)}>
      <Stack gap="sections">
        <Stack>
          <TextField label={words.email} name="email" type="email" autoComplete="username" autoCapitalize="none" placeholder={words.emailExample} defaultValue={state.values?.email} error={state.errors?.email} />
          <PasswordField label={words.password} name="password" autoComplete="current-password" placeholder={words.yourPassword} error={state.errors?.password} />
        </Stack>
        <Stack gap="actions">
          <FormError>{state.problem}</FormError>
          <Button type="submit" loading={pending}>{pending ? words.signingIn : words.signIn}</Button>
          <Button variant="quiet" href={paths.reset}>{words.forgot}</Button>
        </Stack>
      </Stack>
    </form>
  );
}
