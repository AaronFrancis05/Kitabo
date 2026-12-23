// B23 · What Kitabo says to a number with no account (ADR-0023 §5). English only for now: Luganda needs a
// speaker's review. The Connect replies are in connect/code.ts.

/** The signup link, sent at most once per 24 hours (`wa_unknown_reply_due`). */
export const signupReply = (signupUrl: string) =>
  `Kitabo works with an account. Sign up at ${signupUrl}, then connect this WhatsApp from the web.`;
