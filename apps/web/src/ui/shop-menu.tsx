import { CalendarBlankIcon, GearIcon, InfoIcon, SignOutIcon, UsersIcon } from "@kitabo/icons";
import { type ComponentProps, useId } from "react";
import { List, ListRow } from "./list-row.tsx";
import type { Role, ShellPaths } from "./places.ts";
import { ShopMenuButton } from "./shop-menu-button.tsx";
import { words } from "./words.ts";

type Props = {
  shop: string;
  role: Role;
  paths: ShellPaths;
  /** Without an address the row isn't there (F02 D4). */
  supportEmail?: string;
  signOut: ComponentProps<"form">["action"];
};

/** What isn't one of the four places. A sheet on a phone, a menu under the shop's name on desktop. */
export function ShopMenu({ shop, role, paths, supportEmail, signOut }: Props) {
  const form = useId();
  const owner = role === "owner";
  return (
    <ShopMenuButton shop={shop}>
      <List>
        {owner ? <ListRow href={paths.team} icon={<UsersIcon size={20} />} title={words.team} detail={words.teamDetail} /> : null}
        {owner ? <ListRow href={paths.billing} icon={<CalendarBlankIcon size={20} />} title={words.billing} detail={words.billingDetail} /> : null}
        <ListRow href={paths.settings} icon={<GearIcon size={20} />} title={words.settings} detail={owner ? words.settingsDetailOwner : words.settingsDetailMember} />
        {supportEmail ? <ListRow href={`mailto:${supportEmail}`} icon={<InfoIcon size={20} />} title={words.getHelp} detail={words.getHelpDetail} /> : null}
        <ListRow button={{ type: "submit", form }} icon={<SignOutIcon size={20} />} title={words.signOut} />
      </List>
      <form id={form} action={signOut} method={typeof signOut === "string" ? "post" : undefined} hidden />
    </ShopMenuButton>
  );
}
