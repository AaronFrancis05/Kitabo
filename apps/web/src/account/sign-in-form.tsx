"use client";

import { type FormEvent, startTransition, useActionState, useEffect, useRef } from "react";
import { Button } from "../ui/button.tsx";
import { TextField } from "../ui/text-field.tsx";
import { Stack } from "./account-page.tsx";
import { FormError } from "./form-error.tsx";
import { PasswordField } from "./password-field.tsx";
import type { AuthAddress } from "./password-sign-in.ts";
import { paths, type ReturnTo } from "./paths.ts";
import { acceptSession, waitForEmail } from "./sign-in-actions.ts";
import { words } from "./words.ts";

type State = { email?: string; emailError?: string; passwordError?: string; formError?: string };

const load = () => import("./password-sign-in.ts");

export function SignInForm({ auth, next }: { auth: AuthAddress; next?: ReturnTo }) {
  const form = useRef<HTMLFormElement>(null);

  const [state, submit, pending] = useActionState(async (_: State, data: FormData): Promise<State> => {
    const email = String(data.get("email")).trim();
    const password = String(data.get("password"));
    if (!email.includes("@")) return { email, emailError: words.errors.email };
    if (!password) return { email, passwordError: words.errors.noPassword };
    try {
      const answer = await (await load()).signInWithPassword(auth, email, password);
      if (answer.ok) {
        await acceptSession(answer.tokens, next); // leaves this page, unless it failed
        return { email, formError: words.errors.busy };
      }
      if (answer.why === "wrong") return { email, passwordError: words.errors.wrong };
      if (answer.why === "unconfirmed") {
        await waitForEmail(email);
        return { email };
      }
      return { email, formError: words.errors[answer.why] };
    } catch {
      return { email, formError: words.errors.offline }; // the code, or our server, couldn't be reached
    }
  }, {});

  // The focus takes a screen reader to the field, which reads its message out.
  useEffect(() => form.current?.querySelector<HTMLInputElement>("[aria-invalid]")?.focus(), [state]);

  // React empties a form after its action. Sent this way, it keeps what was typed.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!pending) startTransition(() => submit(data));
  };

  // `action` is for a tap before this code has loaded: React holds it back and sends it afterwards, so
  // the browser never puts the password in an address.
  return (
    <form ref={form} action={submit} onSubmit={onSubmit} onFocus={() => void load().catch(() => undefined)} noValidate>
      <Stack gap="sections">
        <Stack>
          <TextField label={words.email} name="email" type="email" autoComplete="username" autoCapitalize="none" placeholder={words.emailExample} defaultValue={state.email} error={state.emailError} />
          <PasswordField label={words.password} name="password" autoComplete="current-password" placeholder={words.yourPassword} error={state.passwordError} />
        </Stack>
        <Stack gap="actions">
          <FormError>{state.formError}</FormError>
          <Button type="submit" loading={pending}>{pending ? words.signingIn : words.signIn}</Button>
          <Button variant="quiet" href={paths.reset}>{words.forgot}</Button>
        </Stack>
      </Stack>
    </form>
  );
}
