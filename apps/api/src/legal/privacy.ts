// B19 D5: the draft privacy notice, served as plain text at GET /legal/privacy. L4 writes the real
// text and bumps CONSENT_VERSION. It must stay true to what the code does: ADR-0018 (identity),
// ADR-0023 (accounts, Connect, the 7-day purge), ADR-0007 (region), ADR-0021 (Sunbird), ADR-0050 (the
// Monday summary), ADR-0051 (monthly reports), invariant 12 (personal data).

export function privacyText(version: string): string {
  return `KITABO PRIVACY NOTICE
Draft, version ${version}

This is a draft. It will be replaced before Kitabo opens to the public, and the new version will
have a new version number.

1. Your account
- You sign up on the web with an email address and a password, or with Google. Your email address is
  kept with your sign-in account, not in your books. Kitabo keeps only a scrambled form of your
  password (a hash), never the password itself.
- If you use Google, Google tells Kitabo your email address, your name and your profile picture, and
  these are kept with your sign-in account. Kitabo does not get your Google password.
- For each sign-in, the time, the internet (IP) address and the type of browser or device are kept.
- Your answers during setup: your shop's name, the wallets you use, and that you agreed, with the
  version you agreed to.

2. Your WhatsApp number
You can connect one WhatsApp number to your account. When you do, Kitabo sends a question to that
number that shows your shop's name and your email address with the first part hidden, such as
a•••@example.com. If you disconnect the number on the web, it is removed from your account. What you
already sent stays, with the details below, and the record of changes to your shop still shows the
number in masked form.

For a connected number, Kitabo keeps:
- Your WhatsApp user ID, which WhatsApp gives each business separately.
- Your phone number in two forms only: a one-way code (a keyed hash) used to recognise you, and a
  masked form such as 2567XXXXX123. Kitabo does not store your full phone number.
- The messages, statements, photos and voice notes you send, and the books Kitabo makes from them.
- The language you speak in your voice notes (Luganda or English), once you tell Kitabo.
- For a voice note, Kitabo keeps the recording and a short masked extract of what was said, not
  the full written text.

Kitabo writes to you first in one case: a summary of the past week, on Monday morning. It goes only to the
connected number of the shop's owner, and only for a week that has something in the books. It shows
money in, money out, the difference, and how much still needs your answer. Kitabo keeps those totals and
whether the message was sent. Send STOP to end this summary and START to get it again; Kitabo records
the change. STOP doesn't end the answers you get when you write to Kitabo.

When the shop's owner asks for a monthly report, Kitabo makes a PDF with the shop's name and that month's
totals, and sends it to the owner's connected number. Kitabo keeps a copy of each report it makes, so
the same report can be opened again.

3. If you write to Kitabo without connecting
Kitabo checks your message only for a connect code, then deletes what it says. It does not download any
photo, file or voice note. It may reply with a link to sign up. It keeps your WhatsApp user ID, the two
forms of your phone number, and the times and types of your messages. If you never connect, these are
deleted 7 days after your first message, in a clean-up that runs once a night.

4. Who processes your data
- Meta (WhatsApp) carries the messages between you and Kitabo, including the Monday
  summary and the totals in it. A report sent to you on WhatsApp is uploaded to Meta first, and Meta
  keeps that upload for 30 days.
- Supabase runs the sign-in accounts, sends the emails that confirm your address or reset your
  password, and stores Kitabo's data, in Frankfurt, Germany.
- Google, only if you choose to sign in with Google, confirms who you are.
- Vercel runs Kitabo's servers.
- An AI provider (Anthropic or Groq) reads documents to pull out the figures. It gets only what it
  needs for that document, and its output is checked by Kitabo's own code.
- Sunbird AI turns your voice notes into text. It gets the recording and the language you chose,
  nothing else. Names and numbers you say aloud are in the recording, so Sunbird hears them.
  Sunbird keeps the recordings it receives and has not yet published how long it keeps them or
  whether it uses them to train its models. Kitabo will not send real customers' voice notes to
  Sunbird until Sunbird confirms these terms in writing.

5. Who can see your books
You, and the people you add to your business in Kitabo. A lender sees them only if you share them.

6. Deleting your data
Ask Kitabo on WhatsApp to delete your data. A self-service "delete my data" option is being built;
until it is ready, a person handles the request.

7. Changes
When this notice changes, the version number above changes.
`;
}
