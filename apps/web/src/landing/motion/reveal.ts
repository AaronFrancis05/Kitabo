import { SplitText } from "gsap/SplitText";
import { type AnimationPlaybackControls, inView, stagger } from "motion";
import { animate } from "motion/mini";
import type { Part } from "./move.ts";
import { place } from "./place.ts";
import { curve, seconds } from "./times.ts";

/** What one text does as it arrives, and how it is put back as it was. */
type Arrival = { motions: AnimationPlaybackControls[]; undo: () => void };

/**
 * Texts arrive as they come into view, each in its own way: a heading rises line by line from behind a mask, a text
 * follows softly line by line, a message comes in as if it were being sent, and anything else rises whole.
 * Only what is still below the screen. SplitText cuts the lines when they are needed and joins them again after.
 */
export const start: Part = () => {
  const [duration, step, ease] = [seconds("--reveal"), seconds("--step"), curve("--ease-glide")];
  const waiting = [...document.querySelectorAll<HTMLElement>("[data-reveal]")].filter((el) => el.getBoundingClientRect().top > innerHeight);
  for (const el of waiting) el.style.opacity = "0";

  const arrivals = new Set<Arrival>();

  const arrive = (el: HTMLElement) => {
    const splits: SplitText[] = [];
    const moved: HTMLElement[] = [el];
    const motions: AnimationPlaybackControls[] = [];
    // `aria: none`: the words stay in the page in their order, and a label is not allowed on a paragraph.
    const lines = (text: Element, mask: boolean) => {
      const split = SplitText.create(text, { type: "lines", tag: "span", aria: "none", ...(mask && { mask: "lines" }) });
      for (const cover of split.masks as HTMLElement[]) cover.style.overflowClipMargin = "0.2em"; // room for g, p and y
      splits.push(split);
      return split.lines;
    };
    const rise = (text: Element, after: number) =>
      motions.push(animate(lines(text, true), { transform: ["translateY(130%)", "translateY(0%)"] }, { duration, delay: stagger(step, { startDelay: after }), ease }));
    const follow = (text: Element, after: number) =>
      motions.push(animate(lines(text, false), { opacity: [0, 1], transform: ["translateY(1.1em)", "translateY(0em)"] }, { duration, delay: stagger(step, { startDelay: after }), ease }));
    const whole = (part: HTMLElement, after: number, from = "40px") => {
      moved.push(part);
      motions.push(animate(part, { opacity: [0, 1], transform: [`translateY(${from})`, "translateY(0px)"] }, { duration, delay: after, ease }));
    };

    const turn = place(el) * step * 1.5;
    if (el.dataset.reveal === "title") rise(el, turn);
    else if (el.dataset.reveal === "text") follow(el, turn + step);
    else if (el.dataset.reveal === "point") {
      [...el.children].forEach((part, i) => (part.tagName === "H3" ? rise(part, turn) : follow(part, turn + step * i)));
    } else {
      whole(el, turn);
      // The message is there first, then what it says, one line after another. The figures only fade: money never rolls.
      const said = el.querySelector("[data-message]");
      if (said) [...said.children].forEach((line, i) => whole(line as HTMLElement, turn + step * (3 + 1.5 * i), "12px"));
    }
    el.style.removeProperty("opacity"); // from here each motion holds back its own part

    const arrival: Arrival = {
      motions,
      undo: () => {
        for (const motion of motions) motion.cancel();
        for (const split of splits) split.revert();
        // Motion leaves its last step written on what it moved.
        for (const part of moved) for (const name of ["opacity", "transform"]) part.style.removeProperty(name);
      },
    };
    arrivals.add(arrival);
    void Promise.all(motions).then(() => {
      if (arrivals.delete(arrival)) arrival.undo();
    });
  };

  const watching = waiting.map((el) => inView(el, () => arrive(el), { margin: "0px 0px -10% 0px" }));
  return () => {
    for (const stop of watching) stop();
    for (const arrival of arrivals) arrival.undo();
    arrivals.clear();
    for (const el of waiting) el.style.removeProperty("opacity");
  };
};
