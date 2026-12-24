"use client";

import { XIcon } from "@kitabo/icons";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useRef } from "react";
import { IconButton } from "./icon-button.tsx";
import { Overlay } from "./overlay.tsx";
import styles from "./sheet.module.css";
import { words } from "./words.ts";

type HeaderProps = { id: string; title: string; first: React.Ref<HTMLHeadingElement>; close: ReactNode };

export const SheetHeader = ({ id, title, first, close }: HeaderProps) => (
  <div className={styles.header}>
    <h2 id={id} ref={first} tabIndex={-1} className="type-heading-s">{title}</h2>
    {close}
  </div>
);

type SheetProps = { title: string; open: boolean; onClose: () => void; children: ReactNode };

/** The proof, filters, changing an answer. Opened by something on the page. */
export function Sheet({ title, open, onClose, children }: SheetProps) {
  const id = useId();
  const first = useRef<HTMLHeadingElement>(null);
  return (
    <Overlay kind="sheet" open={open} onClose={onClose} first={first} labelledBy={id}>
      <SheetHeader id={id} title={title} first={first} close={<IconButton label={words.close} icon={<XIcon size={20} />} onClick={onClose} />} />
      {children}
    </Overlay>
  );
}

/** A sheet with its own address, such as a proof. It opens, reads and closes without JavaScript. */
export function PageSheet({ title, closeHref, children }: { title: string; closeHref: string; children: ReactNode }) {
  const id = useId();
  const first = useRef<HTMLHeadingElement>(null);
  const router = useRouter();
  const close = () => router.push(closeHref, { scroll: false });
  return (
    <Overlay kind="sheet" open openFromServer onClose={close} first={first} labelledBy={id}>
      <SheetHeader id={id} title={title} first={first} close={<IconButton label={words.close} icon={<XIcon size={20} />} href={closeHref} />} />
      {children}
    </Overlay>
  );
}
