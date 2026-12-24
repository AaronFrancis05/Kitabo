import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

// Next's own 404 page uses style attributes, which our CSP blocks (F01 step 6). Its look is F02's.
export default function NotFound() {
  return (
    <main>
      <h1 className="type-heading-l">We can’t find this page</h1>
      <p>
        <Link href="/">Go to Kitabo</Link>
      </p>
    </main>
  );
}
