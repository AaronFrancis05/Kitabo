// B19 D5: the draft terms, served as plain text at GET /legal/terms. L4 writes the real text and
// bumps CONSENT_VERSION. String constants, so the bundle needs no file or markdown loader.

export function termsText(version: string): string {
  return `KITABO TERMS OF USE
Draft, version ${version}

This is a draft. It will be replaced before Kitabo opens to the public, and the new version will
have a new version number.

1. What Kitabo does
Kitabo is a bookkeeping helper on WhatsApp. You send it mobile money statements, receipt photos,
voice notes and messages about your shop. Kitabo turns them into books: money in, money out,
and summaries.

2. Your account
You sign up on the web with your email address and a password, or with Google, and then connect one
WhatsApp number. Use an email address and a number that are your own, and keep your password to
yourself. When Kitabo asks on WhatsApp whether to connect a number, say yes only if you started it
yourself: anyone using a connected number can add to your books.

3. How Kitabo checks your figures
Kitabo checks every statement against its own totals, and it flags anything it is unsure of
so you can confirm it before it counts. Tax figures use the URA rules as we understand them. Each one
is an estimate, not tax advice, so please have a qualified person confirm it before you file or pay.

4. Your part
Send only documents about your own business, or ones you are allowed to share. Do not use
Kitabo for anything other than bookkeeping; it will politely decline other requests.

5. What we keep and why
The Kitabo privacy notice explains what Kitabo keeps, who processes it, and how to have it deleted.

6. Stopping
You can stop using Kitabo at any time by no longer sending it messages, and you can disconnect your
WhatsApp number on the web. Neither one deletes your data: to have it deleted, see the privacy notice.

7. Changes
When these terms change, the version number above changes.
`;
}
