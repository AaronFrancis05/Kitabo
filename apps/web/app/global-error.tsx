"use client";

import "./globals.css";
import "@kitabo/tokens/tokens.css";
import { literata, literataExt } from "../src/fonts.ts";
import { Problem } from "../src/ui/problem.tsx";

/** When the layout itself breaks. It replaces the layout, so it brings its own document. */
export default function GlobalError() {
  return (
    <html lang="en" className={`${literata.variable} ${literataExt.variable}`}>
      <body><Problem /></body>
    </html>
  );
}
