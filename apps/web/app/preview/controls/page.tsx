import { ArrowLeftIcon, DownloadSimpleIcon, EyeIcon, LinkIcon, MagnifyingGlassIcon, TrashIcon, XIcon } from "@kitabo/icons";
import { Button } from "../../../src/ui/button.tsx";
import { Checkbox, RadioGroup } from "../../../src/ui/choice.tsx";
import { IconButton } from "../../../src/ui/icon-button.tsx";
import { SegmentedControl } from "../../../src/ui/segmented-control.tsx";
import { TextField } from "../../../src/ui/text-field.tsx";
import { PreviewPage, PreviewSection, previewMeta } from "../preview-page.tsx";
import styles from "../preview.module.css";

export const metadata = previewMeta("Controls");
const here = "/preview/controls";

export default async function Controls({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const { period = "week" } = await searchParams;
  return (
    <PreviewPage title="Controls">
      <PreviewSection title="Button">
        <div className={styles.line}>
          <Button icon={<DownloadSimpleIcon size={20} />}>Download report</Button>
          <Button href={here}>Open transactions</Button>
          <Button disabled>Download report</Button>
          <Button loading>Downloading…</Button>
        </div>
        <div className={styles.line}>
          <Button variant="secondary" icon={<LinkIcon size={20} />}>Share loan pack</Button>
          <Button variant="secondary" disabled>Share loan pack</Button>
          <Button variant="secondary" loading>Sharing…</Button>
        </div>
        <div className={styles.line}>
          <Button variant="quiet">Get a new code</Button>
          <Button variant="quiet" disabled>Get a new code</Button>
          <Button variant="quiet" loading>Sending…</Button>
        </div>
        <div className={styles.line}>
          <Button variant="danger" icon={<TrashIcon size={20} />}>Delete my data</Button>
          <Button variant="danger" disabled>Delete my data</Button>
          <Button variant="danger" loading>Deleting…</Button>
        </div>
      </PreviewSection>

      <PreviewSection title="Icon button">
        <div className={styles.line}>
          <IconButton variant="secondary" label="Back to Home" icon={<ArrowLeftIcon size={20} />} href={here} />
          <IconButton variant="secondary" label="Search" icon={<MagnifyingGlassIcon size={20} />} />
          <IconButton variant="secondary" label="Delete" icon={<TrashIcon size={20} />} disabled />
          <IconButton label="Close" icon={<XIcon size={20} />} />
          <IconButton label="Delete this file" icon={<TrashIcon size={20} />} disabled />
        </div>
      </PreviewSection>

      <PreviewSection title="Text field">
        <div className={styles.fields}>
          <TextField label="Shop name" hint="This name goes on your reports" placeholder="For example, Sample Shop" />
          <TextField label="Password" type="password" autoComplete="new-password" defaultValue="password" hint="At least 8 characters, with letters and digits" trailing={<IconButton label="Show password" icon={<EyeIcon size={20} />} />} />
          <TextField label="Email" type="email" defaultValue="grace@gmail" error="This email looks incomplete" />
          <TextField label="Your shop" defaultValue="Sample Shop" disabled hint="This name goes on your reports" />
        </div>
      </PreviewSection>

      <PreviewSection title="Checkbox">
        <div className={styles.fields}>
          <Checkbox name="ai">I agree that Kitabo uses AI to read what I send</Checkbox>
          <Checkbox name="ticked" defaultChecked>I agree to the terms</Checkbox>
          <Checkbox name="missing" error="Tick this box to go on">I agree to the privacy policy</Checkbox>
          <Checkbox name="off" disabled>Not now</Checkbox>
          <Checkbox name="on" disabled defaultChecked>Always on</Checkbox>
        </div>
      </PreviewSection>

      <PreviewSection title="Radio">
        <RadioGroup legend="Language" name="language" defaultValue="en" options={[{ value: "en", label: "English" }, { value: "lg", label: "Luganda" }, { value: "sw", label: "Swahili", disabled: true }]} />
      </PreviewSection>

      <PreviewSection title="Segmented control">
        <SegmentedControl label="Period" items={[["week", "Week"], ["month", "Month"], ["year", "Tax year"]].map(([key = "", label = ""]) => ({ href: `${here}?period=${key}`, label, current: key === period }))} />
      </PreviewSection>
    </PreviewPage>
  );
}
