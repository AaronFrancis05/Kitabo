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

2. How Kitabo checks your figures
Kitabo checks every statement against its own totals, and it flags anything it is unsure of
so you can confirm it before it counts. Tax figures use the URA rules as we understand them. Each one
is an estimate, not tax advice, so please have a qualified person confirm it before you file or pay.

3. Your part
Send only documents about your own business, or ones you are allowed to share. Do not use
Kitabo for anything other than bookkeeping; it will politely decline other requests.

4. What we keep and why
The privacy notice (the other link in the same message) explains what Kitabo keeps, who
processes it, and how to have it deleted.

5. Stopping
You can stop using Kitabo at any time by no longer sending it messages. To have your data
deleted, see the privacy notice.

6. Changes
When these terms change, the version number above changes.
`;
}
