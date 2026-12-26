import Link from "next/link";
import type { ComponentProps } from "react";

type Props = Omit<ComponentProps<"a">, "href"> & { href: string; prefetch?: boolean | "auto"; replace?: boolean; scroll?: boolean };

/**
 * A link inside the app, or a plain one for an email or another site. Nothing is fetched ahead
 * unless asked: shop owners pay for data (F02 D14). Only the four places ask.
 */
export function AppLink({ href, prefetch = false, replace, scroll, ...props }: Props) {
  return href.startsWith("/") ? <Link {...{ href, prefetch, replace, scroll }} {...props} /> : <a href={href} {...props} />;
}
