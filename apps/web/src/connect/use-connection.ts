import type { ConnectStatus } from "@kitabo/contracts";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { paths } from "../account/paths.ts";

export type Shown = ConnectStatus | "none";
type Progress = { status: Shown; left: number };

const EVERY_MS = 3_000;
const moving = (status: Shown) => status === "waiting" || status === "confirming";

/**
 * How far the connection is. It asks every 3 seconds, only while the page is on screen, and at once
 * when the owner comes back from WhatsApp (F04 D11).
 */
export function useConnection(id: string | undefined, fromServer: Progress): Progress {
  const router = useRouter();
  const [seen, setSeen] = useState<Progress & { id?: string }>();
  const now = seen && seen.id === id ? seen : fromServer; // a new code starts again from the server's answer
  const watch = id !== undefined && moving(now.status);

  useEffect(() => {
    if (!watch) return;
    const stop = new AbortController();
    let timer = 0;
    let asking = false;
    const later = () => { timer = window.setTimeout(ask, EVERY_MS); };
    async function ask() {
      window.clearTimeout(timer);
      if (asking || document.hidden) return;
      asking = true;
      try {
        const response = await fetch(paths.connectStatus, { cache: "no-store", signal: stop.signal });
        const answer = (response.ok ? await response.json() : null) as ({ id: string | null } & Progress) | null;
        // Signed out, or another tab asked for a newer code: the page itself knows what to show.
        if (response.status === 401 || (answer && answer.id !== id)) router.refresh();
        else if (answer) setSeen({ id, status: answer.status, left: answer.left });
      } catch {
        // No connection just now. The Offline banner says so; ask again.
      }
      asking = false;
      if (!stop.signal.aborted) later();
    }
    later();
    document.addEventListener("visibilitychange", ask, { signal: stop.signal });
    return () => {
      stop.abort();
      window.clearTimeout(timer);
    };
  }, [watch, id, router]);

  return now;
}
