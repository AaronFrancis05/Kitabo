import localFont from "next/font/local";

/**
 * Google Sans Flex Medium, with only the letters of "Continue with Google" (V131, V255). OFL-1.1,
 * app/fonts/LICENSE-google-sans-flex. Not preloaded: Next 16.5 sends a preload to every page, not only to those with the button.
 */
export const googleSans = localFont({
  src: "../../app/fonts/google-sans-flex-button.woff2",
  weight: "500",
  display: "swap",
  preload: false,
  variable: "--font-google",
  adjustFontFallback: "Arial",
});
