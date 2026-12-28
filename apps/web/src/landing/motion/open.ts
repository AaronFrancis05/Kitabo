import type { AnimationPlaybackControlsWithThen } from "motion";
import { animate } from "motion/mini";
import type { Part } from "./move.ts";
import { place } from "./place.ts";
import { ScrollTrigger } from "./scroll.ts";
import { curve, seconds } from "./times.ts";

const OPEN = "inset(0% 0% 0% 0%)";
/** A photo that is still shut, by the way it opens. */
const SHUT: Record<string, string> = { up: "inset(100% 0% 0% 0%)", right: "inset(0% 100% 0% 0%)", left: "inset(0% 0% 0% 100%)" };
/** The longest a photo stays shut for a slow connection, in milliseconds. Then its place opens on plain stone. */
const PATIENCE = 1500;

/** Each photo opens from the side that suits its place, while the photo inside settles from closer by. Only what is still below the screen. */
export const start: Part = () => {
  const [duration, step, opening, settling] = [seconds("--open"), seconds("--step"), curve("--ease-open"), curve("--ease-glide")];
  const waiting = [...document.querySelectorAll<HTMLElement>("picture[data-opens]")].filter((el) => el.getBoundingClientRect().top > innerHeight);
  const running = new Map<AnimationPlaybackControlsWithThen, () => void>();
  let stopped = false;

  // Not inView: the browser measures what is left after clip-path, so it can miss a photo that is shut (D18).
  const reached = (trigger: Element, start: string, onEnter: () => void) => ScrollTrigger.create({ trigger, start, onEnter, once: true });

  const watching = waiting.flatMap((frame) => {
    const img = frame.querySelector("img")!;
    // A browser never fetches a lazy photo that is shut away, so it is asked for a screen ahead, as it would have been.
    // Its place stops skipping its contents too (picture.module.css), or Chrome opens an empty place and adds the photo at the end.
    const near = () => {
      img.loading = "eager";
      frame.style.contentVisibility = "visible";
    };
    const ahead = reached(frame, "top 200%", near);
    const shut = SHUT[frame.dataset.opens!];
    if (!shut) return [ahead]; // the scroll opens this one: zoom.ts
    frame.style.clipPath = shut;
    const open = async () => {
      await Promise.race([img.decode().catch(() => {}), new Promise((done) => setTimeout(done, PATIENCE))]);
      if (stopped) return;
      const delay = place(frame) * step * 1.5;
      const run = (el: HTMLElement, name: string, motion: AnimationPlaybackControlsWithThen) => {
        const end = () => {
          running.delete(motion);
          motion.cancel();
          el.style.removeProperty(name); // Motion leaves its last step written there
        };
        running.set(motion, end);
        void motion.then(end);
      };
      run(frame, "clip-path", animate(frame, { clipPath: [shut, OPEN] }, { duration, delay, ease: opening }));
      run(img, "scale", animate(img, { scale: ["1.3", "1"] }, { duration: duration * 1.25, delay, ease: settling }));
      frame.style.removeProperty("clip-path"); // the motion holds it now
    };
    return [ahead, reached(frame, "15% bottom", () => void open())];
  });

  return () => {
    stopped = true;
    for (const trigger of watching) trigger.kill();
    for (const end of [...running.values()]) end();
    for (const frame of waiting) for (const name of ["clip-path", "content-visibility"]) frame.style.removeProperty(name);
  };
};
