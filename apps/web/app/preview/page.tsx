import * as icons from "@kitabo/icons";
import { colors, signals, typeClasses } from "@kitabo/tokens";
import { PreviewPage, PreviewSection, previewMeta } from "./preview-page.tsx";
import styles from "./preview.module.css";

export const metadata = previewMeta("Foundations");

const MONEY = ["UGX 652,000", "UGX 111,111", "UGX 300,000", "UGX 150,000,000"];

/** The design system beside Figma's `00 Foundations` and `01 Icons`. For us, never for shop owners. */
export default function Preview() {
  return (
    <PreviewPage title="Foundations">
      <PreviewSection title="Colours">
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
      </PreviewSection>

      <PreviewSection title="Type">
        <dl className={styles.type}>
          {Object.entries(typeClasses).map(([name, className]) => (
            <div key={name}>
              <dt className={`type-caption ${styles.quiet}`}>{name}</dt>
              <dd className={className}>{name.startsWith("Money") ? "UGX 2,184,500" : "You earned more this week"}</dd>
            </div>
          ))}
        </dl>
      </PreviewSection>

      <PreviewSection title="Digits line up">
        <ul className={styles.money}>
          {MONEY.map((m) => (
            <li key={m} className="type-money-l">{m}</li>
          ))}
        </ul>
      </PreviewSection>

      <PreviewSection title="Luganda letters">
        <p lang="lg" className="type-body-l">ŋ Ŋ ny ŋŋ</p>
      </PreviewSection>

      <PreviewSection title="State words">
        <p className="type-body-m">{Object.values(signals).map((s) => s.label).join(", ")}</p>
      </PreviewSection>

      <PreviewSection title="Icons">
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
      </PreviewSection>
    </PreviewPage>
  );
}
