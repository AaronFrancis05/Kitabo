/** Every preview page. Each is checked for its 404, its JavaScript, its accessibility and its CSP. */
export const PREVIEW_PAGES = ["/preview", "/preview/controls", "/preview/data", "/preview/states", "/preview/overlays", "/preview/shell"];
/** Pages anyone can open, signed in or not. */
export const OPEN_PAGES = ["/signin", "/signup", "/reset"];
/** Pages of a shop. The tests open them as its owner: `ownerAt` in people.ts. */
export const SHOP_PAGES = ["/home", "/connect", "/transactions"];
export const EMPTY_PAGE = "/preview/empty";
/** 50 payments, for the speed test. The Data page has the same parts, so only its size is checked here. */
export const BUSY_PAGE = "/preview/busy";
/** Breaks on purpose. */
export const CRASH_PAGE = "/preview/crash";
