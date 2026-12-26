"use client";

import { type ReactNode, type RefObject, useEffectEvent, useLayoutEffect, useRef } from "react";
import { cx } from "./cx.ts";
import styles from "./overlay.module.css";

const WIDE = "(min-width: 56em)"; // the breakpoint in the stylesheets

type Props = {
  /** Sheet: from the bottom on a phone, at the right on desktop. Menu: under its button on desktop. */
  kind: "sheet" | "menu" | "dialog";
  open: boolean;
  onClose: () => void;
  /** Gets the focus on opening: the title, or the safe button of a dialog. */
  first: RefObject<HTMLElement | null>;
  labelledBy: string;
  describedBy?: string;
  /** Already open in the server's HTML, so its content shows without JavaScript. */
  openFromServer?: boolean;
  children: ReactNode;
};

/**
 * What floats over a page. The browser's <dialog> holds the focus inside, closes on Escape and gives
 * the focus back. On desktop a sheet and a menu leave the page usable, so there it isn't modal.
 */
export function Overlay({ kind, open, onClose, first, labelledBy, describedBy, openFromServer, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const places = placesToReturn();
    const modal = kind === "dialog" || !matchMedia(WIDE).matches;
    dialog.removeAttribute("open"); // the server's; close() would report a close
    if (modal) dialog.showModal();
    else dialog.show();
    first.current?.focus();

    const listening = new AbortController();
    const { signal } = listening;
    if (!modal) {
      addEventListener("keydown", (e) => { if (e.key === "Escape") close(); }, { signal });
    }
    if (!modal && kind === "menu") {
      // The menu and its button share a parent. A tap or a Tab anywhere else closes it.
      const outside = (e: Event) => { if (!dialog.parentElement?.contains(e.target as Node)) close(); };
      addEventListener("pointerdown", outside, { signal });
      addEventListener("focusin", outside, { signal });
    }
    return () => {
      listening.abort();
      dialog.close();
      // The browser gives the focus back to the opener. If that is gone, the focus is lost, or still in
      // the dialog while it fades: then the next row gets it.
      setTimeout(() => {
        const at = document.activeElement;
        if (!at || at === document.body || dialog.contains(at)) places.find((el) => el.isConnected)?.focus();
      });
    };
  }, [open, kind, first]);

  return (
    <dialog
      ref={ref}
      open={openFromServer}
      className={cx(styles.overlay, styles[kind])}
      role={kind === "dialog" ? "alertdialog" : undefined}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClose={() => { if (open) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} // the scrim
    >
      <div className={styles.panel}>{children}</div>
    </dialog>
  );
}

/** Where the focus goes when an overlay closes: its opener, else the rows after it, else the page's title. */
function placesToReturn(): HTMLElement[] {
  const title = document.querySelector<HTMLElement>("main h1");
  title?.setAttribute("tabindex", "-1");
  const opener = document.activeElement;
  if (!(opener instanceof HTMLElement) || opener === document.body) return title ? [title] : [];
  const row = opener.closest("li") ?? opener;
  const after = [...document.querySelectorAll<HTMLElement>("main li a, main li button")].filter(
    (el) => row.compareDocumentPosition(el) === Node.DOCUMENT_POSITION_FOLLOWING, // after it, and not inside it
  );
  return [opener, ...after, ...(title ? [title] : [])];
}
