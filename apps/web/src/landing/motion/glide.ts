import Lenis from "lenis";
import type { Part } from "./move.ts";
import { gsap, ScrollTrigger } from "./scroll.ts";

/** Lenis: the mouse wheel and the page's own links glide. GSAP's clock drives both, so photos and page move as one. */
export const start: Part = () => {
  const lenis = new Lenis({ lerp: 0.085, anchors: { duration: 1.4, easing: (t) => (t < 0.5 ? 8 * t ** 4 : 1 - (2 - 2 * t) ** 4 / 2) } }); // a link's glide starts and lands softly
  const tick = (time: number) => lenis.raf(time * 1000);
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0); // as Lenis asks, or the page would trail behind the wheel
  return () => {
    gsap.ticker.remove(tick);
    lenis.destroy();
  };
};
