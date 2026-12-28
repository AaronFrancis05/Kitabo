const value = (name: string) => getComputedStyle(document.querySelector("main") ?? document.body).getPropertyValue(name).trim();

/** A time from the stylesheet, in seconds. */
export const seconds = (name: `--${string}`) => parseFloat(value(name)) / (value(name).endsWith("ms") ? 1000 : 1);

/** A cubic-bezier curve from the tokens, as its four numbers. */
export const curve = (name: `--${string}`) => value(name).match(/-?[\d.]+/g)?.map(Number) as [number, number, number, number];
