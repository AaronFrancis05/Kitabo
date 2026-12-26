"use client";

import { type ReactNode, useId, useRef } from "react";
import { Button } from "./button.tsx";
import styles from "./confirm-dialog.module.css";
import { Overlay } from "./overlay.tsx";

type Props = {
  open: boolean;
  /** The question: "Delete all your data?" */
  title: string;
  /** What will happen, and when. */
  children: ReactNode;
  /** Both repeat the action in words, never Yes, No or OK. */
  keep: string;
  onKeep: () => void;
} & (
  | { confirm: string; onConfirm: () => void }
  /** Or it only goes somewhere, and destroys nothing. */
  | { confirm: { label: string; href: string }; onConfirm?: undefined }
);

/** Before something that can't be undone, or that needs one step first. It starts on the safe button; Escape and the scrim are safe too. */
export function ConfirmDialog({ open, title, children, confirm, keep, onConfirm, onKeep }: Props) {
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  return (
    <Overlay kind="dialog" open={open} onClose={onKeep} first={first} labelledBy={`${id}-title`} describedBy={`${id}-body`}>
      <div className={styles.words}>
        <h2 id={`${id}-title`} className="type-heading-s">{title}</h2>
        <p id={`${id}-body`} className="type-body-m">{children}</p>
      </div>
      <div className={styles.actions}>
        {typeof confirm === "string" ? <Button variant="danger" onClick={onConfirm}>{confirm}</Button> : <Button href={confirm.href}>{confirm.label}</Button>}
        <Button variant="secondary" ref={first} onClick={onKeep}>{keep}</Button>
      </div>
    </Overlay>
  );
}
