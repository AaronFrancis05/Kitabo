import { WarningCircleIcon } from "@kitabo/icons";
import styles from "./field-error.module.css";

/** Says what to do, under the field it belongs to. Sentences: design/review/a11y-spec.md. */
export const FieldError = ({ id, children }: { id: string; children: string }) => (
  <p id={id} className={`${styles.error} type-caption`}>
    <WarningCircleIcon size={16} />
    {children}
  </p>
);
