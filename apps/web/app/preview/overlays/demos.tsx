"use client";

import { useState } from "react";
import { Button } from "../../../src/ui/button.tsx";
import { ConfirmDialog } from "../../../src/ui/confirm-dialog.tsx";
import { List, ListRow } from "../../../src/ui/list-row.tsx";
import { Sheet } from "../../../src/ui/sheet.tsx";
import { Toast, type ToastMessage } from "../../../src/ui/toast.tsx";

export function SheetDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>Open a sheet</Button>
      <Sheet title="Filter payments" open={open} onClose={() => setOpen(false)}>
        {Array.from({ length: 30 }, (_, i) => <p key={i}>Line {i + 1} of a long sheet.</p>)}
        <Button onClick={() => setOpen(false)}>Show payments</Button>
      </Sheet>
    </>
  );
}

export function DialogDemo() {
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState("");
  const close = (text: string) => { setAnswer(text); setOpen(false); };
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>Delete my data</Button>
      <ConfirmDialog open={open} title="Delete all your data?" confirm="Delete my data" keep="Keep it" onConfirm={() => close("Deleted")} onKeep={() => close("Kept")}>
        Kitabo will delete your books, statements, photos and voice notes within 7 days. You can’t undo this.
      </ConfirmDialog>
      <p data-testid="answer">{answer}</p>
    </>
  );
}

/** The row that opened the dialog goes away with the answer. */
export function RemoveDemo() {
  const [people, setPeople] = useState(["Nabirye Grace", "Achan Mary", "Okello Peter"]);
  const [removing, setRemoving] = useState<string | null>(null);
  return (
    <>
      <List label="Team">
        {people.map((name) => <ListRow key={name} title={name} button={{ onClick: () => setRemoving(name) }} />)}
      </List>
      <ConfirmDialog
        open={removing !== null}
        title="Remove this person?"
        confirm="Remove"
        keep="Keep"
        onConfirm={() => { setPeople(people.filter((p) => p !== removing)); setRemoving(null); }}
        onKeep={() => setRemoving(null)}
      >
        They won’t see your books any more.
      </ConfirmDialog>
    </>
  );
}

export function ToastDemo() {
  const [message, setMessage] = useState<ToastMessage | null>(null);
  const [undone, setUndone] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setMessage({ id: Date.now(), text: "Saved as Sales.", action: { label: "Undo", onAction: () => setUndone(true) } })}>Save</Button>
      <Button variant="secondary" onClick={() => setMessage({ id: Date.now(), text: "Link copied." })}>Copy link</Button>
      <p data-testid="undone">{undone ? "Undone" : ""}</p>
      <Toast message={message} onDone={() => setMessage(null)} />
    </>
  );
}
