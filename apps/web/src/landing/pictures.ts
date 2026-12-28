import type { StaticImageData } from "next/image";
import closePhone from "./photos/close-phone.webp";
import closeWide from "./photos/close-wide.webp";
import earnedPhone from "./photos/earned-phone.webp";
import earnedWide from "./photos/earned-wide.webp";
import heroPhone from "./photos/hero-phone.webp";
import heroWide from "./photos/hero-wide.webp";
import howPhone from "./photos/how-phone.webp";
import howWide from "./photos/how-wide.webp";
import lenderPhone from "./photos/lender-phone.webp";
import lenderWide from "./photos/lender-wide.webp";
import problemPhone from "./photos/problem-phone.webp";
import problemWide from "./photos/problem-wide.webp";
import receiptPhone from "./photos/receipt-phone.webp";
import receiptWide from "./photos/receipt-wide.webp";
import statementPhone from "./photos/statement-phone.webp";
import statementWide from "./photos/statement-wide.webp";
import taxPhone from "./photos/tax-phone.webp";
import taxWide from "./photos/tax-wide.webp";
import voicePhone from "./photos/voice-phone.webp";
import voiceWide from "./photos/voice-wide.webp";

/** `alt` says what is in the photo. Never that the person uses Kitabo: they don't. */
export type Photo = {
  alt: string;
  phone: StaticImageData;
  wide: StaticImageData;
  /** Where the faces are on the wide file: the middle, from its left and top, and the radius in heights. Ripples never bend them. */
  faces?: readonly (readonly [x: number, y: number, radius: number])[];
};

/**
 * The photo in each place, for now from Unsplash (F03 D2). To swap one, replace its two files, and
 * its line here and in assets/images/manifest.json. Next gives each file a name that changes with it.
 */
export const pictures = {
  hero: { alt: "A trader smiling behind her banana stall in a covered market", phone: heroPhone, wide: heroWide, faces: [[0.648, 0.283, 0.16], [0.16, 0.53, 0.15], [0.29, 0.49, 0.1], [0.495, 0.57, 0.07]] },
  problem: { alt: "A shopkeeper at the counter of a small shop packed with clothes and crafts", phone: problemPhone, wide: problemWide },
  statement: { alt: "A hand holding a phone", phone: statementPhone, wide: statementWide },
  receipt: { alt: "A crumpled paper receipt", phone: receiptPhone, wide: receiptWide },
  voice: { alt: "A man in a flat cap talking on his phone under trees", phone: voicePhone, wide: voiceWide },
  earned: { alt: "A trader in a red headscarf smiling behind bunches of bananas", phone: earnedPhone, wide: earnedWide },
  how: { alt: "A market stall full of tomatoes, watermelons, limes and carrots", phone: howPhone, wide: howWide },
  lender: { alt: "Two men talking across a desk with a laptop on it", phone: lenderPhone, wide: lenderWide },
  tax: { alt: "A person sitting at a wooden table in window light, looking at a phone", phone: taxPhone, wide: taxWide },
  close: { alt: "A woman in a blue dress at the door of a small shop", phone: closePhone, wide: closeWide },
} satisfies Record<string, Photo>;
