"use client";

import { Button } from "../ui/button.tsx";
import { TextField } from "../ui/text-field.tsx";
import { Stack } from "./account-page.tsx";
import { createAccount } from "./email-actions.ts";
import { FormError } from "./form-error.tsx";
import { PasswordField } from "./password-field.tsx";
import { useForm } from "./use-form.ts";
import { words } from "./words.ts";

export function CreateAccountForm() {
  const { state, pending, form } = useForm(createAccount);
  return (
    <form {...form}>
      <Stack gap="sections">
        <Stack>
          <TextField label={words.email} name="email" type="email" autoComplete="username" autoCapitalize="none" placeholder={words.emailExample} defaultValue={state.values?.email} error={state.errors?.email} />
          <PasswordField label={words.password} name="password" autoComplete="new-password" placeholder={words.choosePassword} hint={words.passwordRule} error={state.errors?.password} />
        </Stack>
        <Stack gap="actions">
          <FormError>{state.problem}</FormError>
          <Button type="submit" loading={pending}>{pending ? words.creating : words.create}</Button>
        </Stack>
      </Stack>
    </form>
  );
}
