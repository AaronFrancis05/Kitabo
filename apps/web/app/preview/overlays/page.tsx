import { Button } from "../../../src/ui/button.tsx";
import { PageSheet } from "../../../src/ui/sheet.tsx";
import { PreviewPage, PreviewSection, previewMeta } from "../preview-page.tsx";
import styles from "../preview.module.css";
import { DialogDemo, RemoveDemo, SheetDemo, ToastDemo } from "./demos.tsx";

export const metadata = previewMeta("Overlays");
const here = "/preview/overlays";

export default async function Overlays({ searchParams }: { searchParams: Promise<{ proof?: string }> }) {
  const { proof } = await searchParams;
  return (
    <PreviewPage title="Overlays">
      <PreviewSection title="Sheet">
        <div className={styles.line}>
          <SheetDemo />
          <Button variant="secondary" href={`${here}?proof=1`}>Open a sheet with its own address</Button>
        </div>
      </PreviewSection>
      <PreviewSection title="Confirm dialog">
        <div className={styles.line}><DialogDemo /></div>
        <RemoveDemo />
      </PreviewSection>
      <PreviewSection title="Toast">
        <div className={styles.line}><ToastDemo /></div>
      </PreviewSection>
      {proof ? (
        <PageSheet title="How Kitabo knows this" closeHref={here}>
          <p>From your MTN statement, page 2, line 8.</p>
        </PageSheet>
      ) : null}
    </PreviewPage>
  );
}
