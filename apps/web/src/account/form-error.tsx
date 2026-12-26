import { FieldError } from "../ui/field-error.tsx";
import styles from "./form-error.module.css";

/** What went wrong with the whole form, over its button. The region is always there, so a reader hears it change. */
export const FormError = ({ children }: { children?: string }) => (
  <div role="alert" className={styles.alert}>{children ? <FieldError id="form-error">{children}</FieldError> : null}</div>
);
