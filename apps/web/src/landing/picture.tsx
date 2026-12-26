import { cx } from "../ui/cx.ts";
import styles from "./picture.module.css";
import type { Photo } from "./pictures.ts";

type Props = {
  photo: Photo;
  /** Gives the place its height. */
  className?: string;
  /** The one photo on the first screen. The others wait until the reader comes near them. */
  first?: boolean;
  /** Opens to its full width as it comes up (ADR-0055). */
  opens?: boolean;
};

/** One photo in its place, cropped for a phone and for anything wider. The files are ready-made: no image service. */
export const Picture = ({ photo: { alt, phone, wide, faces }, className, first = false, opens = false }: Props) => (
  <picture className={cx(styles.picture, !first && styles.later, opens && styles.opens, className)} data-opens={opens || undefined} data-faces={faces && JSON.stringify(faces)}>
    <source media="(min-width: 40em)" srcSet={wide.src} width={wide.width} height={wide.height} />
    <img src={phone.src} width={phone.width} height={phone.height} alt={alt} loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : undefined} decoding="async" />
  </picture>
);
