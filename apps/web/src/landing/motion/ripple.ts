import type { Part } from "./move.ts";
import type { Water } from "./water.ts";

/** Fetches Three.js when the mouse first moves over a photo whose faces are marked, and lets drops fall where it goes. */
export const start: Part = () => {
  const wide = matchMedia("(min-width: 40em)"); // the faces are marked on the wide file
  const stops = [...document.querySelectorAll<HTMLElement>("picture[data-faces]")].map((picture) => {
    const section = picture.parentElement!; // the words lie over the photo
    let water: Water | undefined;
    let asked = false;
    let gone = false;
    let last = { x: 0, y: 0, at: 0 };

    const drop = (e: PointerEvent, strength: number) => {
      if (e.pointerType !== "mouse" || !wide.matches) return;
      if (!asked) {
        asked = true;
        import("./water.ts")
          .then(({ pour }) => pour(picture))
          .then((made) => (gone ? made.dry() : (water = made)))
          .catch(() => {}); // no WebGL here: the photo stays as it is
      }
      last = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      water?.drop(e.clientX, e.clientY, strength);
    };
    const moved = (e: PointerEvent) => {
      if (e.timeStamp - last.at > 80 && Math.hypot(e.clientX - last.x, e.clientY - last.y) > 24) drop(e, 0.4);
    };
    const pressed = (e: PointerEvent) => drop(e, 1);

    section.addEventListener("pointermove", moved, { passive: true });
    section.addEventListener("pointerdown", pressed, { passive: true });
    return () => {
      gone = true;
      section.removeEventListener("pointermove", moved);
      section.removeEventListener("pointerdown", pressed);
      water?.dry();
    };
  });
  return () => stops.forEach((stop) => stop());
};
