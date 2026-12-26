import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountPage } from "../../src/account/account-page.tsx";
import { NewPasswordForm } from "../../src/account/new-password-form.tsx";
import { paths } from "../../src/account/paths.ts";
import { words } from "../../src/account/words.ts";
import { cameFromResetLink } from "../../src/server/reset-link.ts";

export const metadata: Metadata = { title: words.newPasswordTitle };

export default async function NewPassword() {
  if (!(await cameFromResetLink())) redirect(`${paths.reset}?note=old-link`);
  return (
    <AccountPage title={words.newPasswordTitle}>
      <NewPasswordForm />
    </AccountPage>
  );
}
