import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css"; // first: it sets the layer order
import "@kitabo/tokens/tokens.css";
import { literata, literataExt } from "../src/fonts.ts";

export const metadata: Metadata = {
  title: { default: "Kitabo", template: "%s · Kitabo" },
  // Not in search results until launch (L5): a stranger can’t finish signing up yet (F03 D3).
  robots: { index: false, follow: false },
};

/** Lets the bar of places reach the edge of an iPhone; the parts keep clear of its corners themselves. */
export const viewport: Viewport = { viewportFit: "cover" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request, because its scripts need that request's nonce (F01 D12).
  await connection();
  return (
    <html lang="en" className={`${literata.variable} ${literataExt.variable}`}>
      <body>{children}</body>
    </html>
  );
}
