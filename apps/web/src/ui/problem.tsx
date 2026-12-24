import button from "./button.module.css";
import { cx } from "./cx.ts";
import { MessagePage } from "./message-page.tsx";
import { words } from "./words.ts";

/**
 * Something of ours broke. "Try again" is a link to this same address. It isn't a Button, because
 * this page is sent with every other page, and Button would bring its icon and next/link along.
 */
export const Problem = () => (
  <>
    <title>{`${words.somethingWrong} · Kitabo`}</title>
    <MessagePage title={words.somethingWrong} action={<a href="" className={cx(button.button, button.primary, "type-label-m")}>{words.tryAgain}</a>}>
      {words.ourFault}
    </MessagePage>
  </>
);
