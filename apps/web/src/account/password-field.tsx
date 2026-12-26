"use client";

import { EyeIcon, EyeSlashIcon } from "@kitabo/icons";
import { type ComponentProps, useState } from "react";
import { IconButton } from "../ui/icon-button.tsx";
import { TextField } from "../ui/text-field.tsx";
import { words } from "./words.ts";

type Props = Omit<ComponentProps<typeof TextField>, "type" | "trailing">;

/** Paste and password managers work: nothing here stops them. */
export function PasswordField(props: Props) {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      {...props}
      type={shown ? "text" : "password"}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      trailing={
        <IconButton label={words.showPassword} aria-pressed={shown} icon={shown ? <EyeSlashIcon size={20} /> : <EyeIcon size={20} />} onClick={() => setShown(!shown)} />
      }
    />
  );
}
