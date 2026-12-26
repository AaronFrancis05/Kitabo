import type { ReactNode } from "react";
import { AccountPage } from "../account/account-page.tsx";
import { words } from "../account/words.ts";
import { ErrorPanel } from "../ui/states.tsx";

/** When the API can't say who is signed in: what failed, and Try again. Nobody is signed out (F04 D6). */
export const Unreachable = ({ title, here, aside }: { title: string; here: string; aside?: ReactNode }) => (
  <AccountPage title={title} aside={aside}>
    <ErrorPanel what={words.unreachable} next={words.unreachableNext} retry={here} />
  </AccountPage>
);
