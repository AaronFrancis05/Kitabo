import { type ComponentProps, type ReactNode, useId } from "react";
import { FieldError } from "./field-error.tsx";
import styles from "./text-field.module.css";

type Props = {
  label: string;
  /** One line of help. An error takes its place. */
  hint?: string;
  error?: string;
  /** An IconButton inside the field, such as "Show password". */
  trailing?: ReactNode;
} & Omit<ComponentProps<"input">, "className" | "style" | "id" | "children" | "aria-invalid" | "aria-describedby">;

/** The label always stays; a placeholder is only an example. */
export function TextField({ label, hint, error, trailing, ...input }: Props) {
  const id = useId();
  const message = `${id}-message`;
  return (
    <div className={styles.field}>
      <label htmlFor={id} className="type-label-m">{label}</label>
      <div className={styles.control}>
        <input
          type="text"
          {...input}
          id={id}
          className="type-body-m"
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? message : undefined}
        />
        {trailing}
      </div>
      {error ? <FieldError id={message}>{error}</FieldError> : hint ? <p id={message} className={`${styles.hint} type-caption`}>{hint}</p> : null}
    </div>
  );
}
