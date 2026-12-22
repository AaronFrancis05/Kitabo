// B19 D5: the draft privacy notice, served as plain text at GET /legal/privacy. L4 writes the real
// text and bumps CONSENT_VERSION. It must stay true to what the code does: ADR-0018 (identity),
// ADR-0007 (region), ADR-0021 (Sunbird), invariant 12 (personal data).

export function privacyText(version: string): string {
  return `KITABO PRIVACY NOTICE
Draft, version ${version}

This is a draft. It will be replaced before Kitabo opens to the public, and the new version will
have a new version number.

1. What Kitabo keeps
- Your WhatsApp user ID, which WhatsApp gives each business separately.
- Your phone number in two forms only: a one-way code (a keyed hash) used to recognise you, and a
  masked form such as 2567XXXXX123. Kitabo does not store your full phone number.
- The messages, statements, photos and voice notes you send, and the books Kitabo makes from them.
- Your answers during sign-up: your shop's name, the wallets you use, and that you agreed.
- The language you speak in your voice notes (Luganda or English), once you tell Kitabo.
- For a voice note, Kitabo keeps the recording and a short masked extract of what was said, not
  the full written text.

2. If you choose "No thanks"
Kitabo keeps only the one-way code of your phone number and the fact that you declined, and deletes
what you had sent.

3. Who processes your data
- Meta (WhatsApp) carries the messages between you and Kitabo.
- Supabase stores Kitabo's data, in Frankfurt, Germany.
- Vercel runs Kitabo's servers.
- An AI provider (Anthropic or Groq) reads documents to pull out the figures. It gets only what it
  needs for that document, and its output is checked by Kitabo's own code.
- Sunbird AI turns your voice notes into text. It gets the recording and the language you chose,
  nothing else. Names and numbers you say aloud are in the recording, so Sunbird hears them.
  Sunbird keeps the recordings it receives and has not yet published how long it keeps them or
  whether it uses them to train its models. Kitabo will not send real customers' voice notes to
  Sunbird until Sunbird confirms these terms in writing.

4. Who can see your books
You, and the people you add to your business in Kitabo. A lender sees them only if you share them.

5. Deleting your data
Ask Kitabo on WhatsApp to delete your data. A self-service "delete my data" option is being built;
until it is ready, a person handles the request.

6. Changes
When this notice changes, the version number above changes.
`;
}
