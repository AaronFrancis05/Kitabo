import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import styles from "./preview.module.css";

const PAGES = [
  ["/preview", "Foundations"],
  ["/preview/controls", "Controls"],
  ["/preview/data", "Data"],
  ["/preview/states", "States"],
  ["/preview/overlays", "Overlays"],
  ["/preview/shell", "Shell"],
] as const;

/** Preview pages exist only where KITABO_PREVIEW=1. Shop owners get a 404. */
export function previewOnly() {
  if (process.env.KITABO_PREVIEW !== "1") notFound();
}

export const previewMeta = (title: string): Metadata => ({ title: `Preview: ${title}`, robots: { index: false, follow: false } });

export function PreviewPage({ title, children }: { title: string; children: ReactNode }) {
  previewOnly();
  return (
    <>
      <header className={styles.top}>
        <nav aria-label="Preview pages">
          <ul className={styles.pages}>
            {PAGES.map(([href, name]) => (
              <li key={href}>
                <a href={href} className="type-label-m" aria-current={name === title ? "page" : undefined}>{name}</a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className={styles.page}>
        <h1 className="type-heading-l">{title}</h1>
        {children}
      </main>
    </>
  );
}

export function PreviewSection({ title, children }: { title: string; children: ReactNode }) {
  const id = title.toLowerCase().replaceAll(/[^a-z]+/g, "-");
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id} className="type-heading-m">{title}</h2>
      {children}
    </section>
  );
}
