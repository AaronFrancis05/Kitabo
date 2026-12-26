import type { ComponentProps } from "react";
import { places } from "../account/paths.ts";
import { signOut } from "../account/setup-actions.ts";
import type { Shop } from "../server/guard.ts";
import { PageFrame } from "../ui/page-frame.tsx";

type Props = { shop: Shop } & Pick<ComponentProps<typeof PageFrame>, "title" | "back" | "aside" | "savedAt" | "current" | "children">;

/** Around every page of a shop: PageFrame with this shop, this person's role, and our addresses. */
export const ShopPage = ({ shop, ...page }: Props) => <PageFrame {...page} shop={shop.name} role={shop.role} paths={places} helpCount={0} signOut={signOut} />;
