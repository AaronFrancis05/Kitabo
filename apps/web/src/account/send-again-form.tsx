"use client";

import type { ReactNode } from "react";
import { Button } from "../ui/button.tsx";
import { Stack } from "./account-page.tsx";
import { sendAgain } from "./email-actions.ts";
import { FormError } from "./form-error.tsx";
import { FormDone } from "./form-done.tsx";
import { useForm } from "./use-form.ts";
import { words } from "./words.ts";

export function SendAgainForm({ children }: { children: ReactNode }) {
  const { state, pending, form } = useForm(sendAgain);
  return (
    <form {...form}>
      <Stack gap="actions">
        <FormError>{state.problem}</FormError>
        <FormDone>{state.done}</FormDone>
        <Button type="submit" variant="secondary" loading={pending}>{pending ? words.sending : words.sendAgain}</Button>
        {children}
      </Stack>
    </form>
  );
}
