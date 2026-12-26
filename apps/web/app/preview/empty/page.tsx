import { previewMeta, previewOnly } from "../preview-page.tsx";

export const metadata = previewMeta("Empty");

/** The zero point of the JavaScript budget (ADR-0052): what a page of ours costs before it does anything. */
export default function Empty() {
  previewOnly();
  return (
    <main>
      <h1 className="type-heading-l">Empty</h1>
    </main>
  );
}
