import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

// ScrollTrigger writes an empty style attribute on a body that has none, which the CSP reports. So it has one.
document.body.style.setProperty("--moving", "1");
gsap.registerPlugin(ScrollTrigger);

export { gsap, ScrollTrigger };
