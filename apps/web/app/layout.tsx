import type { ReactNode } from "react";

// Bare shell: no styles, tokens or components until Gate D2 (F01/F02).
export const metadata = { title: "Kitabo" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
