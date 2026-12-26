import { CheckIcon } from "@kitabo/icons";
import { type ComponentProps, type ReactNode, useId } from "react";
import styles from "./choice.module.css";
import { FieldError } from "./field-error.tsx";

type InputProps = Omit<ComponentProps<"input">, "className" | "style" | "id" | "type" | "children" | "aria-invalid" | "aria-describedby">;

/** For consents: one per box, and never ticked in advance. The whole row is the tap area. */
export function Checkbox({ children, error, ...input }: InputProps & { children: ReactNode; error?: string }) {
  const id = useId();
  return (
    <div className={styles.choice}>
      <label className={styles.row}>
        <input type="checkbox" {...input} aria-invalid={error ? true : undefined} aria-describedby={error ? id : undefined} />
        <CheckIcon size={16} className={styles.tick} />
        <span className="type-body-m">{children}</span>
      </label>
      {error ? <div className={styles.error}><FieldError id={id}>{error}</FieldError></div> : null}
    </div>
  );
}

type RadioGroupProps = {
  /** The question. */
  legend: string;
  name: string;
  options: readonly { value: string; label: string; disabled?: boolean }[];
  defaultValue?: string;
  error?: string;
};

/** Pick one. The arrow keys move between the options. */
export function RadioGroup({ legend, name, options, defaultValue, error }: RadioGroupProps) {
  const id = useId();
  return (
    <fieldset className={styles.group} aria-describedby={error ? id : undefined}>
      <legend className="type-label-m">{legend}</legend>
      {options.map(({ value, label, disabled }) => (
        <div key={value} className={styles.choice}>
          <label className={styles.row}>
            <input type="radio" name={name} value={value} defaultChecked={value === defaultValue} disabled={disabled} />
            <span className="type-body-m">{label}</span>
          </label>
        </div>
      ))}
      {error ? <FieldError id={id}>{error}</FieldError> : null}
    </fieldset>
  );
}
