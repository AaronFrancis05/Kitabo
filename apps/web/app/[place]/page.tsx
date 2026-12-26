import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { paths, type ReturnTo } from "../../src/account/paths.ts";
import { landingFor, signedIn } from "../../src/server/guard.ts";
import { ShopPage } from "../../src/shell/shop-page.tsx";
import { Unreachable } from "../../src/shell/unreachable.tsx";
import { words } from "../../src/shell/words.ts";
import { type Place, placesFor, type Role } from "../../src/ui/places.ts";
import { EmptyState } from "../../src/ui/states.tsx";
import { words as ui } from "../../src/ui/words.ts";

/** Places the menu names before their page is built. Take one off when its own folder exists (F06, F08, F09, F12–F14). */
const COMING = ["transactions", "help", "reports", "team", "billing", "settings"] as const;
type Coming = (typeof COMING)[number];

type Props = { params: Promise<{ place: string }> };

async function placeOf({ params }: Props): Promise<Coming> {
  const { place } = await params;
  return COMING.find((p) => paths[p] === `/${place}`) ?? notFound();
}

const isPlace = (place: Coming): place is Coming & Place => place === "transactions" || place === "help" || place === "reports";

/** What this role's own menu offers. The API is what keeps the rest from them. */
const opens = (role: Role, place: Coming) => (isPlace(place) ? placesFor[role].includes(place) : place === "settings" || role === "owner");

export const generateMetadata = async (props: Props): Promise<Metadata> => ({ title: ui[await placeOf(props)] });

export default async function ComingPage(props: Props) {
  const place = await placeOf(props);
  const here: ReturnTo = paths[place];
  const person = await signedIn(here);
  if (!person) return <Unreachable title={ui[place]} here={here} />;
  if (!person.shop || !opens(person.shop.role, place)) redirect(landingFor(person));

  return (
    <ShopPage shop={person.shop} title={ui[place]} current={isPlace(place) ? place : undefined}>
      <EmptyState title={words.notReady}>{words.notReadyNext}</EmptyState>
    </ShopPage>
  );
}
