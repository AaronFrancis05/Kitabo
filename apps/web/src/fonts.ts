import localFont from "next/font/local";

// Literata, weight axis only (V232), from @fontsource-variable/literata 5.3.1. Licence: OFL-1.1,
// app/fonts/LICENSE-literata. next/font needs literal values here.

export const literata = localFont({
  src: "../app/fonts/literata-latin.woff2",
  weight: "200 900",
  display: "swap",
  variable: "--font-literata",
  adjustFontFallback: "Times New Roman",
});

/**
 * Luganda's ŋ and other letters outside Latin-1. `unicode-range` means a browser downloads it only
 * for a page that uses one. It comes first in the font list (globals.css), or the Latin font's
 * fallback would draw those letters.
 */
export const literataExt = localFont({
  src: "../app/fonts/literata-latin-ext.woff2",
  weight: "200 900",
  display: "swap",
  preload: false,
  variable: "--font-literata-ext",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

/** Google Sans Flex Medium, with only the letters of "Continue with Google" (V131, V255). OFL-1.1, app/fonts/LICENSE-google-sans-flex. */
export const googleSans = localFont({
  src: "../app/fonts/google-sans-flex-button.woff2",
  weight: "500",
  display: "swap",
  variable: "--font-google",
  adjustFontFallback: "Arial",
});
