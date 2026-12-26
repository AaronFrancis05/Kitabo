"use client";

import { Button } from "../ui/button.tsx";
import { Stack } from "./account-page.tsx";
import { FormError } from "./form-error.tsx";
import { saveNewPassword } from "./password-actions.ts";
import { PasswordField } from "./password-field.tsx";
import { useForm } from "./use-form.ts";
import { words } from "./words.ts";

export function NewPasswordForm() {
  const { state, pending, form } = useForm(saveNewPassword);
  return (
    <form {...form}>
      <Stack gap="sections">
        <PasswordField label={words.newPassword} name="password" autoComplete="new-password" placeholder={words.choosePassword} hint={words.passwordRule} error={state.errors?.password} />
        <Stack gap="actions">
          <FormError>{state.problem}</FormError>
          <Button type="submit" loading={pending}>{pending ? words.saving : words.saveNewPassword}</Button>
        </Stack>
      </Stack>
    </form>
  );
}
