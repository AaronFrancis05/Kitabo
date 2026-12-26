// @lint-path: apps/web/src/ui/sheet.ts
// @expect: no-restricted-imports
import { gsap } from "gsap";

export const open = (el: Element) => gsap.to(el, { opacity: 1 });
