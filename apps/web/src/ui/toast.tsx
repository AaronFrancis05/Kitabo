"use client";

import { durations } from "@kitabo/tokens";
import { useEffect, useEffectEvent, useState } from "react";
import { cx } from "./cx.ts";
import styles from "./toast.module.css";

const STAYS_MS = 10_000; // Figma asks for at least 6 s (F02 D12)

export type ToastMessage = {
  /** New for each message, so the same words can be said again. */
  id: string | number;
  /** One sentence. Never an error, and never the only place for something the owner must read. */
  text: string;
  /** The same action must exist elsewhere on the page. */
  action?: { label: string; onAction: () => void };
};

/** Says that something just happened. Keep it on the page, and pass the message when there is one. */
export const Toast = ({ message, onDone }: { message: ToastMessage | null; onDone: () => void }) => (
  <div role="status" className={styles.region}>
    {message ? <Shown key={message.id} {...message} onDone={onDone} /> : null}
  </div>
);

function Shown({ text, action, onDone }: ToastMessage & { onDone: () => void }) {
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const done = useEffectEvent(onDone);
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => (leaving ? done() : setLeaving(true)), leaving ? durations.close : STAYS_MS);
    return () => clearTimeout(timer);
  }, [held, leaving]);
  const hold = () => { setHeld(true); setLeaving(false); };
  const release = () => setHeld(false);
  return (
    <div
      className={cx(styles.toast, leaving && styles.leaving)}
      onPointerEnter={hold}
      onPointerLeave={release}
      onFocus={hold}
      onBlur={release}
    >
      <p className="type-body-s">{text}</p>
      {action ? <button type="button" className="type-label-m" onClick={() => { action.onAction(); onDone(); }}>{action.label}</button> : null}
    </div>
  );
}
