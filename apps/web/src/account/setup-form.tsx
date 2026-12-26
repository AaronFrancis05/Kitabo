"use client";

import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/choice.tsx";
import { TextField } from "../ui/text-field.tsx";
import { Stack } from "./account-page.tsx";
import { FormError } from "./form-error.tsx";
import { setUpShop } from "./setup-actions.ts";
import styles from "./setup-form.module.css";
import { useForm } from "./use-form.ts";
import { words } from "./words.ts";

const WALLETS = [["mtn", "MTN MoMo"], ["airtel", "Airtel Money"], ["bank", words.bank]] as const;

export function SetupForm({ terms, privacy }: { terms: string; privacy: string }) {
  const { state, pending, form } = useForm(setUpShop);
  return (
    <form {...form}>
      <Stack gap="sections">
        <TextField label={words.shopName} name="shop" autoComplete="organization" placeholder={words.shopExample} hint={words.shopHint} defaultValue={state.values?.shop} error={state.errors?.shop} />
        <fieldset className={styles.wallets}>
          <legend className="type-label-m">{words.wallets}</legend>
          {WALLETS.map(([value, label]) => <Checkbox key={value} name="wallet" value={value} defaultChecked={state.wallets?.includes(value)}>{label}</Checkbox>)}
        </fieldset>
        <div>
          <Checkbox name="agree" error={state.errors?.consent}>{words.consent}</Checkbox>
          <div className={styles.legal}>
            <Button variant="secondary" href={terms} newTab>{words.readTerms}</Button>
            <Button variant="secondary" href={privacy} newTab>{words.readPrivacy}</Button>
          </div>
        </div>
        <Stack gap="actions">
          <FormError>{state.problem}</FormError>
          <Button type="submit" loading={pending}>{pending ? words.settingUp : words.setUp}</Button>
        </Stack>
      </Stack>
    </form>
  );
}
