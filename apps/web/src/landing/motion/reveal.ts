import { inView } from "motion";
import { animate } from "motion/mini";
import type { Part } from "./move.ts";
import { curve, seconds } from "./times.ts";

/** How many parts before this one stand on the same line, so a row arrives from left to right. */
const place = (el: HTMLElement) => {
  const row = [...(el.parentElement?.children ?? [])].filter((other) => (other as HTMLElement).offsetTop === el.offsetTop);
  return Math.max(0, row.indexOf(el));
};

/** Takes back what the motion put on a text, and nothing else. */
const clear = (el: HTMLElement) => ["opacity", "transform", "clip-path"].forEach((name) => el.style.removeProperty(name));

/** Motion: headings are uncovered, and other texts rise, as they come into view. Only what is still below the screen. */
export const start: Part = () => {
  const [duration, step, ease] = [seconds("--reveal"), seconds("--step"), curve("--ease-out")];
  const waiting = [...document.querySelectorAll<HTMLElement>("[data-reveal]")].filter((el) => el.getBoundingClientRect().top > innerHeight);
  for (const el of waiting) el.style.opacity = "0";

  const running = new Set<{ cancel: () => void }>();
  const watching = waiting.map((el) =>
    inView(
      el,
      () => {
        const title = el.dataset.reveal === "title";
        const motion = animate(
          el,
          {
            opacity: [0, 1],
            transform: [title ? "translateY(0.6em)" : "translateY(32px)", "translateY(0px)"],
            ...(title && { clipPath: ["inset(0% 0% 100% 0%)", "inset(0% 0% -20% 0%)"] }),
          },
          { duration, delay: place(el) * step, ease },
        );
        running.add(motion);
        motion.then(() => {
          running.delete(motion);
          motion.cancel();
          clear(el);
        });
      },
      { amount: 0.15 },
    ),
  );

  return () => {
    for (const stop of watching) stop();
    for (const motion of running) motion.cancel();
    waiting.forEach(clear);
  };
};
