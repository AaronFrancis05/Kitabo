"use client";

import { useEffect } from "react";

type Connection = { saveData?: boolean };

/** The first sign that someone is going to look around. Until then nothing of this is fetched. */
const SIGNS = ["scroll", "wheel", "touchstart", "pointermove", "keydown"] as const;

/**
 * Sets the page moving at the visitor's first move, once it is loaded (ADR-0055). The page is complete without it: with reduced motion,
 * data saving or a failed download, it simply stays still.
 */
export function Moving() {
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let stop: (() => void) | undefined;
    let gone = false;

    const start = () => {
      const { connection } = navigator as Navigator & { connection?: Connection };
      if (gone || stop || still.matches || connection?.saveData) return;
      stop = () => {};
      import("./motion/move.ts").then(({ move }) => {
        if (stop) stop = move();
      }, () => {});
    };
    const end = () => {
      stop?.();
      stop = undefined;
    };
    const noticed = () => {
      forget();
      if (document.readyState === "complete") start();
      else addEventListener("load", start, { once: true });
    };
    const forget = () => SIGNS.forEach((sign) => removeEventListener(sign, noticed));
    const change = () => (still.matches ? end() : start());

    for (const sign of SIGNS) addEventListener(sign, noticed, { passive: true });
    still.addEventListener("change", change);
    return () => {
      gone = true;
      forget();
      removeEventListener("load", start);
      still.removeEventListener("change", change);
      end();
    };
  }, []);
  return null;
}
