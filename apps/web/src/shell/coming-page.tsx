import { redirect } from "next/navigation";
import { paths } from "../account/paths.ts";
import { landingFor, signedIn } from "../server/guard.ts";
import { type Place, placesFor, type Role } from "../ui/places.ts";
import { EmptyState } from "../ui/states.tsx";
import { words as ui } from "../ui/words.ts";
import { ShopPage } from "./shop-page.tsx";
import { Unreachable } from "./unreachable.tsx";
import { words } from "./words.ts";

type Coming = "transactions" | "help" | "reports" | "team" | "billing" | "settings";

const isPlace = (place: Coming): place is Coming & Place => place === "transactions" || place === "help" || place === "reports";

/** What this role's own menu offers. The API is what keeps the rest from them. */
const opens = (role: Role, place: Coming) => (isPlace(place) ? placesFor[role].includes(place) : place === "settings" || role === "owner");

/**
 * A place the menu names before its page is built (F06, F08, F09, F12–F14). Each has a folder of its own:
 * one `app/[place]` would catch every wrong address too, and its not-found page is empty without JavaScript.
 */
export async function ComingPage({ place }: { place: Coming }) {
  const here = paths[place];
  const person = await signedIn(here);
  if (!person) return <Unreachable title={ui[place]} here={here} />;
  if (!person.shop || !opens(person.shop.role, place)) redirect(landingFor(person));

  return (
    <ShopPage shop={person.shop} title={ui[place]} current={isPlace(place) ? place : undefined}>
      <EmptyState title={words.notReady}>{words.notReadyNext}</EmptyState>
    </ShopPage>
  );
}
