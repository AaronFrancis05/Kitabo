"use client";

import { CheckIcon, CircleNotchIcon, ClockIcon, CopyIcon, XIcon } from "@kitabo/icons";
import { type ReactNode, useState } from "react";
import { Stack } from "../account/account-page.tsx";
import { FormError } from "../account/form-error.tsx";
import { paths, signInAgain } from "../account/paths.ts";
import { useForm } from "../account/use-form.ts";
import { Button } from "../ui/button.tsx";
import { ConfirmDialog } from "../ui/confirm-dialog.tsx";
import { cx } from "../ui/cx.ts";
import { Hidden } from "../ui/hidden.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { newCode } from "./connect-actions.ts";
import styles from "./connect-card.module.css";
import { type Shown, useConnection } from "./use-connection.ts";
import { words } from "./words.ts";

type Props = {
  status: Shown;
  code?: { id: string; code: string; url: string; left: number };
  /** The question the bot asks, word for word. */
  question: string;
  /** For a wide screen: the QR code and Kitabo's number. */
  computer?: ReactNode;
  /** Where "Do this later" goes, and what it is called once the number is connected. */
  later: { href: string; done: string };
};

const LOOK: Record<Shown, { title: string; text: string; icon?: ReactNode }> = {
  none: { title: words.connect, text: words.start },
  waiting: { title: words.connect, text: words.sendCode },
  confirming: { title: words.sayYes, text: words.tapYes, icon: <CircleNotchIcon size={20} className={styles.turning} /> },
  connected: { title: words.ready, text: words.sendFirst, icon: <CheckIcon size={20} className={styles.match} /> },
  declined: { title: words.declined, text: words.tappedNo, icon: <XIcon size={20} /> },
  expired: { title: words.expired, text: words.tenMinutes, icon: <ClockIcon size={20} className={styles.review} /> },
};

/** Connect your WhatsApp, in every state. The buttons keep their place in the page, so the focus is never lost. */
export function ConnectCard({ status: first, code, question, computer, later }: Props) {
  const { status, left } = useConnection(code?.id, { status: first, left: code?.left ?? 0 });
  const { state, pending, form } = useForm(newCode);
  const [closed, setClosed] = useState<object>();
  const { title, text, icon } = LOOK[status];
  const changed = status !== first;
  const live = status === "waiting" || status === "confirming";

  return (
    <div className={styles.column}>
      {/* Says each change once. Quiet until there is one. */}
      <Hidden><span role="status">{changed ? `${title}. ${text}` : state.done}</span></Hidden>
      <section className={styles.card}>
        <div key={status} className={cx(styles.words, changed && styles.fades)}>
          <h1 className={cx("type-heading-s", styles.title)}>{icon}{title}</h1>
          <p className="type-body-m">{text}</p>
        </div>
        {status === "waiting" && code ? (
          <div className={styles.code}>
            <CodeRow code={code.code} />
            <p className={cx("type-caption", styles.quiet)}>{words.expiresIn(Math.ceil(left / 60))}</p>
          </div>
        ) : null}
        {status === "waiting" ? computer : null}
        {status === "confirming" ? <p className={cx("type-body-s", styles.question)}>{question}</p> : null}
        <Stack gap="actions">
          <FormError>{state.problem}</FormError>
          {code && (live || status === "connected") ? <Button href={status === "waiting" ? code.url : code.url.split("?")[0]!}>{words.open}</Button> : null}
          {live ? <noscript><Button variant="secondary" href={paths.connect}>{words.checkAgain}</Button></noscript> : null}
          {status === "confirming" || status === "connected" ? null : (
            <form {...form} className={styles.form}>
              <Button type="submit" variant={status === "waiting" ? "quiet" : "primary"} loading={pending}>
                {pending ? words.gettingCode : status === "none" ? words.getCode : words.newCode}
              </Button>
            </form>
          )}
        </Stack>
      </section>
      {status === "connected" ? <Button variant="secondary" href={later.href}>{later.done}</Button> : <Button variant="quiet" href={later.href}>{words.later}</Button>}
      <ConfirmDialog
        open={state.signInAgain === true && closed !== state}
        title={words.againTitle}
        confirm={{ label: words.again, href: signInAgain(paths.connect) }}
        keep={words.notNow}
        onKeep={() => setClosed(state)}
      >
        {words.againText}
      </ConfirmDialog>
    </div>
  );
}

function CodeRow({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 4_000);
    } catch {
      // The browser said no. The code is on screen to type or select.
    }
  };
  return (
    <div className={styles.row}>
      {/* Plain text, not a heading, and read letter by letter (a11y-spec, F04). */}
      <p className="type-heading-l">
        <span aria-hidden="true">{code}</span>
        <Hidden>{[...code].filter((c) => c !== "-").join(" ")}</Hidden>
      </p>
      <IconButton label={words.copyCode} icon={copied ? <CheckIcon size={20} /> : <CopyIcon size={20} />} onClick={() => void copy()} />
      <Hidden><span role="status">{copied ? words.copied : null}</span></Hidden>
    </div>
  );
}
