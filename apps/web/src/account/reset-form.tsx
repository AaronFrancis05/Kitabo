"use client";

import { Button } from "../ui/button.tsx";
import { TextField } from "../ui/text-field.tsx";
import { Stack } from "./account-page.tsx";
import { askForReset } from "./email-actions.ts";
import { FormError } from "./form-error.tsx";
import { paths } from "./paths.ts";
import { useForm } from "./use-form.ts";
import { words } from "./words.ts";

export function ResetForm() {
  const { state, pending, form } = useForm(askForReset);
  return (
    <form {...form}>
      <Stack gap="sections">
        <TextField label={words.email} name="email" type="email" autoComplete="username" autoCapitalize="none" placeholder={words.emailExample} defaultValue={state.values?.email} error={state.errors?.email} />
        <Stack gap="actions">
          <FormError>{state.problem}</FormError>
          <Button type="submit" loading={pending}>{pending ? words.sending : words.sendLink}</Button>
          <Button variant="quiet" href={paths.signIn}>{words.backToSignIn}</Button>
        </Stack>
      </Stack>
    </form>
  );
}
