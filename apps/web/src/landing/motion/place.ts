/** How many parts before this one stand on the same line, so a row arrives from left to right. */
export const place = (el: HTMLElement): number => {
  const item = el.closest<HTMLElement>("[data-row]") ?? el;
  const row = [...(item.parentElement?.children ?? [])].filter((other) => (other as HTMLElement).offsetTop === item.offsetTop);
  return Math.max(0, row.indexOf(item));
};
