import { CaretRightIcon } from "@kitabo/icons";
import type { ComponentProps, ReactNode } from "react";
import { AppLink } from "./app-link.tsx";
import { cx } from "./cx.ts";
import styles from "./list-row.module.css";
import surface from "./row-surface.module.css";

type Look = {
  title: string;
  detail?: string;
  /** At size 20. */
  icon?: ReactNode;
  /** A setting's present value. */
  value?: string;
  /** How something stands, always in words: "Invited". */
  status?: string;
};
/** A link opens a page and ends in the small arrow. A button acts at once. With neither, a tap does nothing. */
type Props = Look & (
  | { href: string; button?: undefined }
  | { button: Pick<ComponentProps<"button">, "type" | "onClick" | "form" | "name" | "value">; href?: undefined }
  | { href?: undefined; button?: undefined }
);

/** One line in a menu or a list. Goes in a List. */
export function ListRow({ title, detail, icon, value, status, href, button }: Props) {
  const content = (
    <>
      {icon}
      <span className={styles.body}>
        <span className={styles.words}>
          <span className="type-body-m">{title}</span>
          {detail ? <span className={cx("type-body-s", styles.quiet)}>{detail}</span> : null}
        </span>
        {value ? <span className={cx("type-body-m", styles.end, styles.quiet)}>{value}</span> : null}
        {status ? <span className={cx("type-label-m", styles.end)}>{status}</span> : null}
      </span>
      {href === undefined ? null : <CaretRightIcon size={20} />}
    </>
  );
  const className = cx(styles.row, (href !== undefined || button) && surface.surface);
  return (
    <li>
      {href !== undefined ? (
        <AppLink href={href} className={className}>{content}</AppLink>
      ) : button ? (
        <button type="button" {...button} className={className}>{content}</button>
      ) : (
        <div className={className}>{content}</div>
      )}
    </li>
  );
}

export const List = ({ children, label }: { children: ReactNode; label?: string }) => (
  <ul aria-label={label} className={styles.list}>{children}</ul>
);
