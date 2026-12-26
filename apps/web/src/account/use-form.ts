import { unstable_rethrow } from "next/navigation";
import { type FormEvent, useActionState, useEffect, useRef, useState, useTransition } from "react";
import { words } from "./words.ts";

/** What a form says after it was sent. `values` go back into the fields; a password never does. */
export type FormState = {
  values?: Partial<Record<"email" | "shop", string>>;
  errors?: Partial<Record<"email" | "password" | "shop" | "consent", string>>;
  wallets?: string[];
  /** Wrong with the whole form, not one field. */
  problem?: string;
  /** Connecting needs a sign-in from the last 15 minutes. */
  signInAgain?: boolean;
  /** It worked, and the page stays. */
  done?: string;
};

type Action = (before: FormState, data: FormData) => Promise<FormState>;

/**
 * A form that keeps what was typed, says when Kitabo can't be reached, and takes the focus to the
 * first field that needs fixing. With a Server Function it also works before, or without, JavaScript.
 */
export function useForm(action: Action) {
  const ref = useRef<HTMLFormElement>(null);
  const [early, submit, sendingEarly] = useActionState(action, {}); // sent before this code had loaded
  const [answer, setAnswer] = useState<FormState>();
  const [sending, start] = useTransition();
  const state = answer ?? early;
  const pending = sending || sendingEarly;

  // The focus takes a screen reader to the field, which reads its message out.
  useEffect(() => ref.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus(), [state]);

  // React empties a form after its action. Sent this way, it keeps what was typed.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (pending) return;
    start(async () => {
      try {
        const next = await action(state, data);
        start(() => setAnswer(next));
      } catch (error) {
        unstable_rethrow(error); // going to another page arrives as an error
        start(() => setAnswer({ problem: words.errors.offline }));
      }
    });
  };

  return { state, pending, form: { ref, action: submit, onSubmit, noValidate: true } };
}
