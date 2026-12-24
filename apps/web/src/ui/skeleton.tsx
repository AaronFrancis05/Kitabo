import type { ReactNode } from "react";
import figures from "./figures.module.css";
import { cx } from "./cx.ts";
import { Hidden } from "./hidden.tsx";
import styles from "./skeleton.module.css";
import { words } from "./words.ts";

/** One flat block. It keeps still: no shimmer. */
const Block = ({ width, height }: { width: number; height: number }) => (
  <svg className={styles.block} width={width} height={height} aria-hidden="true">
    <rect width="100%" height="100%" rx={2} />
  </svg>
);

/** One block on a line as high as the text it stands for. */
export const LineBlock = ({ type, width, height }: { type: string; width: number; height: number }) => (
  <span className={cx(type, styles.line)}><Block width={width} height={height} /></span>
);

/** A line of text that is loading. */
export const LineSkeleton = ({ width = 240 }: { width?: number }) => <LineBlock type="type-body-m" width={width} height={16} />;

/** A StatGroup that is loading. The first tile keeps the lead figure's height. */
export const StatGroupSkeleton = ({ tiles = 3, lead = true }: { tiles?: number; lead?: boolean }) => (
  <div className={figures.group}>
    {Array.from({ length: tiles }, (_, i) => (
      <div key={i} className={figures.tile}>
        <LineBlock type="type-body-s" width={72} height={12} />
        <div className={figures.values}>
          <LineBlock type={lead && i === 0 ? "type-money-xl" : "type-money-l"} width={168} height={24} />
          <LineBlock type="type-caption" width={200} height={12} />
        </div>
      </div>
    ))}
  </div>
);

/** Says "Loading" once, and shows the blocks only after a short wait, so a fast answer never flashes them. */
export const Loading = ({ children }: { children: ReactNode }) => (
  <div>
    <p role="status"><Hidden>{words.loading}</Hidden></p>
    <div className={styles.wait} aria-hidden="true">{children}</div>
  </div>
);
