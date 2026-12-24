"use client";

import { CaretDownIcon, XIcon } from "@kitabo/icons";
import { type ReactNode, useId, useRef, useState } from "react";
import { cx } from "./cx.ts";
import { IconButton } from "./icon-button.tsx";
import { Overlay } from "./overlay.tsx";
import surface from "./row-surface.module.css";
import { SheetHeader } from "./sheet.tsx";
import styles from "./shop-menu.module.css";
import { words } from "./words.ts";

/** The shop's name, and what opens from it. The rows come from the server. */
export function ShopMenuButton({ shop, children }: { shop: string; children: ReactNode }) {
  const id = useId();
  const first = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div className={styles.menu}>
      <button
        type="button"
        aria-label={`${shop}, ${words.shopMenu}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cx(styles.shop, surface.surface)}
      >
        <span className={styles.name}>{shop}</span>
        <CaretDownIcon size={20} className={styles.phone} />
        <CaretDownIcon size={16} className={styles.wide} />
      </button>
      <Overlay kind="menu" open={open} onClose={close} first={first} labelledBy={id}>
        {/* On desktop the name above is title enough, so the focus goes to the first row. */}
        <div className={styles.phone}>
          <SheetHeader id={id} title={shop} first={first} close={<IconButton label={words.close} icon={<XIcon size={20} />} onClick={close} />} />
        </div>
        {/* A link to another page leaves this menu in place, so a tap on it closes the menu. */}
        <div className={styles.rows} onClick={(e) => { if ((e.target as Element).closest("a")) close(); }}>{children}</div>
      </Overlay>
    </div>
  );
}
