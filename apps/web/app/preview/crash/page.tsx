import { previewMeta, previewOnly } from "../preview-page.tsx";

export const metadata = previewMeta("Crash");

/** Breaks on purpose, to see what the reader gets. */
export default function Crash() {
  previewOnly();
  throw new Error("Preview: this page always breaks");
}
