/**
 * What one block of a page can be. Offline isn't here: it is about the whole page, which keeps
 * showing what it had (OnlineStatus).
 */
export type BlockState<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "empty" }
  /** `what` says what failed: "Your week didn’t load". `lastGood` is a time: "14:05". */
  | { status: "error"; what: string; lastGood?: string };
