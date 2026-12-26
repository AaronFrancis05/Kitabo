import { MomoStatementIcon, VoiceNoteIcon } from "@kitabo/icons";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { mayConnect, paths } from "../../src/account/paths.ts";
import styles from "../../src/home/home.module.css";
import { words } from "../../src/home/words.ts";
import { landingFor, signedIn } from "../../src/server/guard.ts";
import { ShopPage } from "../../src/shell/shop-page.tsx";
import { Unreachable } from "../../src/shell/unreachable.tsx";
import { Button } from "../../src/ui/button.tsx";
import { Hidden } from "../../src/ui/hidden.tsx";
import { List, ListRow } from "../../src/ui/list-row.tsx";
import { EmptyState } from "../../src/ui/states.tsx";
import { words as ui } from "../../src/ui/words.ts";

export const metadata: Metadata = { title: ui.home };

/** The approved "Nothing yet" Home (frame 79:713), for every shop until F05 brings the figures. */
export default async function Home() {
  const person = await signedIn(paths.home);
  if (!person) return <Unreachable title={ui.home} here={paths.home} />;
  const { shop, phone } = person;
  if (!shop || shop.role === "staff") redirect(landingFor(person));

  return (
    <ShopPage shop={shop} current="home">
      <div>
        <h1><Hidden>{ui.home}</Hidden></h1>
        <EmptyState title={words.title} action={phone || !mayConnect(shop.role) ? undefined : <Button href={paths.connect}>{words.connect}</Button>}>{words.text}</EmptyState>
      </div>
      <section aria-labelledby="can-send" className={styles.send}>
        <h2 id="can-send" className="type-heading-s">{words.canSend}</h2>
        <List>
          <ListRow icon={<MomoStatementIcon size={20} />} title={words.statement} detail={words.statementDetail} />
          <ListRow icon={<VoiceNoteIcon size={20} />} title={words.voice} detail={words.voiceDetail} />
        </List>
      </section>
    </ShopPage>
  );
}
