"use client";

import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Hidden } from "./hidden.tsx";
import styles from "./online-status.module.css";
import { words } from "./words.ts";

function subscribe(onChange: () => void) {
  addEventListener("online", onChange);
  addEventListener("offline", onChange);
  return () => {
    removeEventListener("online", onChange);
    removeEventListener("offline", onChange);
  };
}

/**
 * Says when the phone goes offline and comes back, once each. The page keeps showing what it had.
 * `children` is the OfflineBanner: the server draws it, so its icons stay out of the browser's code.
 */
export function OnlineStatus({ children }: { children: ReactNode }) {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const [wasOffline, setWasOffline] = useState(false);
  if (!online && !wasOffline) setWasOffline(true);
  return (
    <div role="status" className={styles.status}>
      {!online ? children : wasOffline ? <Hidden>{words.backOnline}</Hidden> : null}
    </div>
  );
}
