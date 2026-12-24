import * as icons from "@kitabo/icons";
import { colors, signals, typeClasses } from "@kitabo/tokens";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import styles from "./preview.module.css";

export const metadata: Metadata = { title: "Preview", robots: { index: false, follow: false } };

const MONEY = ["UGX 652,000", "UGX 111,111", "UGX 300,000", "UGX 150,000,000"];

/** The design system beside Figma's `00 Foundations` and `01 Icons`. For us, never for shop owners. */
export default function Preview() {
  if (process.env.KITABO_PREVIEW !== "1") notFound();
  return (
    <main className={styles.page}>
      <h1 className="type-heading-l">Preview</h1>

      <section className={styles.section} aria-labelledby="colours">
        <h2 id="colours" className="type-heading-m">Colours</h2>
        <ul className={styles.swatches}>
          {Object.entries(colors).map(([name, value]) => (
            <li key={name} className="type-caption">
              <svg className={styles.swatch} aria-hidden="true">
                <rect width="100%" height="100%" fill={value} />
              </svg>
              {name}
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="type">
        <h2 id="type" className="type-heading-m">Type</h2>
        <dl className={styles.type}>
          {Object.entries(typeClasses).map(([name, className]) => (
            <div key={name}>
              <dt className={`type-caption ${styles.quiet}`}>{name}</dt>
              <dd className={className}>{name.startsWith("Money") ? "UGX 2,184,500" : "You earned more this week"}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={styles.section} aria-labelledby="money">
        <h2 id="money" className="type-heading-m">Digits line up</h2>
        <ul className={styles.money}>
          {MONEY.map((m) => (
            <li key={m} className="type-money-l">{m}</li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="luganda">
        <h2 id="luganda" className="type-heading-m">Luganda letters</h2>
        <p lang="lg" className="type-body-l">ŋ Ŋ ny ŋŋ</p>
      </section>

      <section className={styles.section} aria-labelledby="states">
        <h2 id="states" className="type-heading-m">State words</h2>
        <p className="type-body-m">{Object.values(signals).map((s) => s.label).join(", ")}</p>
      </section>

      <section className={styles.section} aria-labelledby="icons">
        <h2 id="icons" className="type-heading-m">Icons</h2>
        <ul className={styles.icons}>
          {Object.entries(icons).map(([name, Icon]) => (
            <li key={name} className="type-caption">
              <span className={styles.sizes}>
                <Icon size={16} />
                <Icon size={20} />
                <Icon size={24} />
              </span>
              {name.replace(/Icon$/, "")}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
