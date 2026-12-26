import styles from "./form-error.module.css";

/** Says that it worked, when the page stays the same. Always there, as FormError is. */
export const FormDone = ({ children }: { children?: string }) => <div role="status" className={styles.alert}>{children ? <p className="type-body-m">{children}</p> : null}</div>;
