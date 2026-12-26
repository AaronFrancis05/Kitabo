import "server-only";
import { encode } from "uqr";
import styles from "./connect-card.module.css";

/** Drawn on the server as one path, so it costs the browser nothing. The space around it comes from the card. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} width={160} height={160} shapeRendering="crispEdges" className={styles.qr}>
      <path d={path} fill="currentColor" />
    </svg>
  );
}
