// @lint-path: apps/web/src/landing/motion/zoom.ts
import { gsap } from "gsap";

export const open = (el: Element) => gsap.to(el, { opacity: 1 });
