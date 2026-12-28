import type { Part } from "./move.ts";
import { gsap } from "./scroll.ts";

/** A photo is always this much larger than its frame, so it can drift without showing an edge. */
const NEAR = 1.12;
const NEARER = 1.24;
/** How far it drifts each way, in % of its height: less than half of what NEAR leaves over. */
const DRIFT = 5;

/** GSAP: what the scroll itself moves. The scroll is the pace, so nothing here has a curve or a time. */
export const start: Part = () => {
  // A wheel already glides (glide.ts). A finger doesn't, so the photos follow it a moment later, without steps.
  const scrub = matchMedia("(hover: hover) and (pointer: fine)").matches || 0.5;
  const all = gsap.context(() => {
    const [first, ...others] = document.querySelectorAll<HTMLElement>("main picture");
    if (first) {
      // Leaving the first screen: the photo comes closer while its words lift away.
      const trigger = first.parentElement!;
      gsap.fromTo(first, { "--zoom": 1 }, { "--zoom": 1.18, ease: "none", scrollTrigger: { trigger, start: "top top", end: "bottom top", scrub } });
      gsap.fromTo(first.nextElementSibling, { y: 0, opacity: 1 }, { y: -56, opacity: 0, ease: "power1.in", scrollTrigger: { trigger, start: "20% top", end: "90% top", scrub } });
    }
    others
      .filter((frame) => frame.getBoundingClientRect().top > innerHeight) // one already on screen would jump
      .forEach((frame, i) => {
        const img = frame.querySelector("img");
        const [from, to] = i % 2 === 0 ? [NEARER, NEAR] : [NEAR, NEARER];
        gsap.fromTo(img, { yPercent: -DRIFT, scale: from }, { yPercent: DRIFT, scale: to, ease: "none", scrollTrigger: { trigger: frame, start: "top bottom", end: "bottom top", scrub } });
        // The market photo starts as a small window and grows until it fills its place.
        if (frame.dataset.opens === "window")
          gsap.fromTo(frame, { clipPath: "inset(18% 26% 18% 26%)" }, { clipPath: "inset(0% 0% 0% 0%)", ease: "none", scrollTrigger: { trigger: frame, start: "top 95%", end: "top 18%", scrub } });
      });
  });
  return () => all.revert();
};
