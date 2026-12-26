import type { ComponentProps } from "react";
import { paths } from "../account/paths.ts";
import { signOut } from "../account/setup-actions.ts";
import type { Shop } from "../server/guard.ts";
import { PageFrame } from "../ui/page-frame.tsx";
import type { ShellPaths } from "../ui/places.ts";

const places: ShellPaths = {
  home: paths.home,
  transactions: "/transactions",
  help: "/help",
  reports: "/reports",
  team: "/team",
  billing: "/billing",
  settings: "/settings",
};

type Props = { shop: Shop } & Pick<ComponentProps<typeof PageFrame>, "title" | "back" | "aside" | "savedAt" | "current" | "children">;

/** Around every page of a shop: PageFrame with this shop, this person's role, and our addresses. */
export const ShopPage = ({ shop, ...page }: Props) => <PageFrame {...page} shop={shop.name} role={shop.role} paths={places} helpCount={0} signOut={signOut} />;
