/** One kind of motion. It starts at once, and gives back what stops it and puts the page as it was. */
export type Part = () => () => void;

/** Lets the browser draw and answer taps first, so a slow phone never has two parts to start at once. */
const breathe = () => new Promise((done) => setTimeout(done, 0));

/** Starts every part that suits this device, one after another. */
export function move(): () => void {
  const parts: (() => Promise<{ start: Part }>)[] = [() => import("./reveal.ts"), () => import("./open.ts"), () => import("./zoom.ts")];
  if (matchMedia("(hover: hover) and (pointer: fine)").matches) parts.push(() => import("./glide.ts"), () => import("./ripple.ts"));

  const stops: (() => void)[] = [];
  let stopped = false;
  void (async () => {
    for (const part of parts) {
      try {
        const { start } = await part();
        await breathe();
        if (stopped) return;
        stops.push(start());
      } catch {} // not downloaded: that part stays still
    }
  })();
  return () => {
    stopped = true;
    for (const stop of stops) stop();
  };
}
