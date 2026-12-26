import type { Part } from "./move.ts";
import { gsap } from "./scroll.ts";

const NEAR = 1.18;

/** GSAP: each photo zooms slowly with the scroll, one closer, the next further away. picture.module.css applies `--zoom`. */
export const start: Part = () => {
  const all = gsap.context(() => {
    const [first, ...others] = document.querySelectorAll<HTMLElement>("main picture");
    if (first) gsap.fromTo(first, { "--zoom": 1 }, { "--zoom": NEAR, ease: "none", scrollTrigger: { trigger: first, start: "top top", end: "bottom top", scrub: true } });
    others.forEach((photo, i) => {
      const [from, to] = i % 2 === 0 ? [NEAR, 1] : [1, NEAR];
      gsap.fromTo(photo, { "--zoom": from }, { "--zoom": to, ease: "none", scrollTrigger: { trigger: photo, start: "top bottom", end: "bottom top", scrub: true } });
    });
    // The wide photo opens to its full width as it comes up.
    for (const photo of document.querySelectorAll<HTMLElement>("[data-opens]")) {
      gsap.fromTo(photo, { "--closed": "14%" }, { "--closed": "0%", ease: "none", scrollTrigger: { trigger: photo, start: "top bottom", end: "top 25%", scrub: true } });
    }
  });
  return () => all.revert();
};
