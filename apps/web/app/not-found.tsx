import type { Metadata } from "next";
import { Button } from "../src/ui/button.tsx";
import { MessagePage } from "../src/ui/message-page.tsx";
import { words } from "../src/ui/words.ts";

export const metadata: Metadata = { title: "Page not found" };

// Next's own 404 page uses style attributes, which our CSP blocks (F01 step 6).
export default function NotFound() {
  return <MessagePage title={words.notFound} action={<Button href="/">{words.goHome}</Button>}>{words.notFoundNext}</MessagePage>;
}
