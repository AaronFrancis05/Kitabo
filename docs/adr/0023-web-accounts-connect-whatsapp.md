# ADR-0023: Accounts start on the web (email + password, Google); WhatsApp is connected afterwards with a code and a Yes

- **Status:** accepted 2026-12-22 (design approved by the user in session 90); supersedes [ADR-0022](0022-web-signin-starts-in-whatsapp.md) and B19's WhatsApp-first account creation (flows §8)
- **Date:** 2026-12-22
- **Feature(s):** B23 (built); F04 (sign-up, sign-in and setup screens), F13 (connected number, disconnect); B26, B29, F12 use the fresh-session guard
- **Deciders:** user + Claude sessions 89 (direction), 90 (design)

## Context
- ADR-0022 started web sign-in in WhatsApp, and accounts were created only by WhatsApp onboarding (B19), each with a synthetic email `<id>@wa.kitabo.invalid` ([V91](../facts.md)). B23 built it in steps 1–11 (s87–s88). Its migration is on Frankfurt (s89), but no route was ever deployed, and `private.web_signins` holds 0 rows.
- In session 89 the user changed direction:
  - accounts start on the web with email + password or Google;
  - WhatsApp is a feature connected afterwards;
  - a number with no account gets only a signup link.
- **Supabase Auth facts:**
  - The built-in mailer only sends to the project's team addresses, at 2 emails per hour. Custom SMTP lifts that and starts at 30 per hour. Confirm email is on by default when hosted, and local Auth sends to Mailpit ([V113](../facts.md)). Per-IP limits are in [V114](../facts.md).
  - Google and password accounts with the same email are linked automatically, and Auth then removes unconfirmed identities on that user. Email signup on an address that already exists returns an obfuscated user and sends nothing ([V115](../facts.md)).
  - The leaked-password check needs the Pro plan ([V116](../facts.md)).
  - The installed auth-js lists the `amr` methods `password`, `oauth`, `otp` and `totp` ([V117](../facts.md)).
- **Google** needs no app verification for `openid`, `email` and `profile`. Until brand verification, the consent screen shows a domain rather than the app name ([V118](../facts.md)).
- **Email providers:** prices are in [V119](../facts.md). Kitabo has no sending domain yet ([Q51](../facts.md)).
- **Schema (B03):**
  - `profiles.phone_hash` and `phone_masked` are `not null`, but a web account has no phone until it connects one;
  - `consents.business_id` is required, so consent is recorded when the shop is created.
- **WhatsApp:**
  - The person messages the bot first, so replies fall inside the 24 h window and can be free-form ([V85](../facts.md)), including reply buttons ([V90](../facts.md)).
  - A sender is a BSUID, and a phone is kept only as a hash plus a mask ([ADR-0018](0018-whatsapp-identity-bsuid.md)).
  - Inbound webhooks are verified before parsing (SEC-01, invariant 11).
- **Frankfurt holds one account,** the user's own (synthetic email, 1 shop, 148 test transactions, their phone linked). Counted in s90.

## Decision
A Kitabo account is a Supabase Auth account made on the web with email + password or Google, and the shop is set up on the web. A signed-in owner or staff member connects one WhatsApp number: they send a short code from that phone, then tap **Yes** on a message that names the account and the shop. A number that isn't connected gets only a signup link, and nothing from it is processed.

1. **Auth configuration** (local and hosted):
   - Email provider on, with **Confirm email on**, and signup on. Google on, with only the `openid`, `email` and `profile` scopes. Phone provider, anonymous sign-in and manual linking off. Automatic linking by confirmed email stays as Supabase does it (V115).
   - Passwords need at least 8 characters, with lowercase, uppercase, digits and symbols (tightened by the user on 2026-12-23, s102; it was letters and digits). The leaked-password check waits for a Pro plan (V116), so its advisor WARN is accepted until then.
   - Email link expiry goes back to Auth's default of 3600 s. ADR-0022's 60 s existed only for `generate_link`.
   - `site_url` is the web origin, with the web's auth callback on the redirect allow-list.
   - TOTP MFA enrol and verify stay on (admin).
   - **Email sender:** Supabase's built-in mailer until Kitabo has a domain. That means team addresses only, at 2 per hour (V113), which is enough to test with the user's own address. Custom SMTP (Resend, V119) on that domain must be in place before the first outside person signs up with email (Q51, L5). Google sign-up sends no email, so it works for anyone from the start. Locally, all mail goes to Mailpit.
   - No CAPTCHA in B23, since it would be a new service. It comes back before public launch (F04/L1).
2. *(Replaced by [ADR-0054](0054-web-server-calls-the-api.md), 2026-12-24: our web server holds the session and calls the API.)* **The browser** signs up and signs in through supabase-js directly: password sign-up, password sign-in, Google, password reset. The session lives in `@supabase/ssr` cookies (F04). Everything else goes through `apps/api` as the signed-in user (ADR-0004, unchanged).
3. **Setup** (`POST /v1/account/setup`, signed in, code under `system/**`):
   - It takes the consent version (terms, privacy, AI processing and WhatsApp messages, all required), the shop name (1–80 characters) and the wallets (MTN, Airtel, bank).
   - In one transaction it creates the profile (no phone yet), the shop, the owner membership, the consent rows, the wallet accounts plus cash, and the audit rows. The user id comes **only from the verified JWT**.
   - Each person may own one shop; a second call returns 409 `already_set_up`. Staff join other shops by invitation (F12).
   - A session exists only after the email is confirmed (or for a Google account), so setup never runs for an unconfirmed address.
4. **Connect WhatsApp:**
   1. **Start** (`POST /v1/whatsapp/connect`): needs a sign-in under 15 minutes old, an owner or staff role in the chosen shop, and no number already connected. It stores only a SHA-256 hash of an 8-character Crockford base32 code (about 40 bits, shown `XXXX-XXXX`), valid **10 minutes**. A newer code cancels the person's older pending ones, and a person gets at most 5 codes per 15 minutes. It returns the code, a `wa.me` link with "Connect XXXX-XXXX" filled in, and `expires_at`.
   2. **Claim** (an inbound text, after signature verification, first in `wa.ingest`, matched by code, no AI):
      - **pending and unexpired, and this number isn't connected to anyone:** the code is bound to the sender's BSUID and the bot asks, with reply buttons: "Connect this WhatsApp to the Kitabo account a•••@gmail.com (shop: <name>)? Only say yes if this is your own account. [Yes, connect] [No]". The masked email is computed when the message is sent and is never stored in Kitabo's tables;
      - **Yes from the same sender**, while the code is still valid, links the number. The profile gets the number's hash and mask. The number ↔ person ↔ shop link starts, so uploads now go to that shop. The code is used, an audit row is written, and the bot says "Connected. Send a statement, a receipt photo or a voice note." A tap from any other sender changes nothing;
      - **No:** the code is declined, the bot says "OK, not connected", and nothing is linked;
      - **the number is already connected:** to the same person, "This WhatsApp is already connected." To someone else, "This WhatsApp is connected to another Kitabo account. Disconnect it there first." Only the sender's own chat sees either message;
      - **an unknown, expired, used or declined code:** one uniform reply, "That code didn't work. Get a new one on the Kitabo web page." After 5 failed codes per number per hour, the bot stops replying to codes.
   3. **Status** (`GET /v1/whatsapp/connect/{id}`, only for the person who started it): `waiting`, `confirming`, `connected`, `declined` or `expired`.
   4. **Disconnect** (`DELETE /v1/whatsapp/connection`, signed in): ends the link, clears the profile's phone hash and mask, and writes an audit row. The number is unknown again.
   5. **One-to-one:** a person has at most one connected number, and a number belongs to at most one person. This is enforced by unique keys.
5. **Numbers that aren't connected:**
   - The bot answers at most once per 24 hours with "Kitabo works with an account. Sign up at <web>/signup, then connect this WhatsApp from the web." (plus Luganda once B19's strings have it).
   - The message text is dropped at once, media is never downloaded, and nothing is extracted.
   - Only the message id, the BSUID and the phone hash and mask are kept, so Meta's retries stay idempotent (invariant 8).
   - A nightly job deletes everything about a number that never connected after **7 days**.
6. **Retired:**
   - B19's chat setup (consent, shop name, wallets) and the bot creating Auth users (`waAuthEmail`, synthetic emails);
   - ADR-0022's start, status and redeem routes, the browser secret, the link token and the `generate_link` minting.
   - A new migration drops `private.web_signins`, its functions and its purge job (0 rows), and adds the connect-code table. Pushed migrations are never edited.
7. **Kept from ADR-0022 and B23:**
   - the code format and parser, and the claim running first in `wa.ingest`;
   - the per-IP limits ([V112](../facts.md)) and log redaction, which now also covers email addresses;
   - the **15-minute rule** for sensitive actions (connect WhatsApp, share link, export, delete, team changes), now read from the newest `password`, `oauth` or `otp` entry in `amr`. To re-authenticate, you sign in again;
   - admin access: `aal2` (TOTP), the server-set admin role, and a TOTP check under 8 hours old; and `admin:grant`.
8. **The existing account:** the Frankfurt account gets the user's real email, set and confirmed by one admin call with the secret key. Its shop, its data and its phone link stay. Local test data is reset.
9. **Never stored or logged by Kitabo:** connect codes (stored only as hashes), passwords (Auth stores bcrypt hashes), provider tokens (none requested) and email addresses (they live only in `auth.users`).

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Web-first accounts; Connect by a code sent from the phone, then Yes (chosen)** | The sign-in people know, and Google means no password; members without WhatsApp (accountants, SACCO officers) can have accounts; no sign-in link through WhatsApp, so Q50 and the `generate_link` trap go; the bot never creates accounts; less is kept from unknown numbers | Email delivery is now on the critical path (Q51); the web can be probed for accounts (Supabase obfuscates, timing unmeasured); onboarding needs web screens (F04/F05) |
| B. Keep ADR-0022 (WhatsApp-first accounts and sign-in) | Already built; no mailer or Google client; no account enumeration | Not the user's direction; people without WhatsApp can't have accounts; mobile sign-in depends on Q50 |
| C. Web-first; Connect by phone OTP (the web takes a number, Kitabo sends a code to it) | A familiar screen | The web takes phone numbers again (enumeration, V108); needs an authentication template outside the 24 h window (Q6 price and approval) |
| D. Web-first; Connect links at once, no Yes | One tap fewer | A stranger can get an owner to send the stranger's code, and the owner's statements then flow into the stranger's books |
| E. WhatsApp-first accounts that add an email later | Keeps B19 as built | The opposite of the user's direction |

## Consequences
- **Good:**
  - Standard sign-up and sign-in, with no Kitabo-built login tokens.
  - Members without WhatsApp can have accounts.
  - A phone number never enters Auth or the web form.
  - Unknown numbers leave almost nothing behind.
  - Retiring B19's chat setup shortens the WhatsApp path to two steps: connect, then upload.
- **Bad / accepted risks:**
  - Until Kitabo has a domain and SMTP, email sign-up works only for team addresses, and others must use Google. No outside user signs up before F04 anyway.
  - **Account probing on the web:**
    - sign-up returns an obfuscated user for an existing email (V115);
    - password sign-in and reset are meant to answer the same either way;
    - timing differences are unmeasured, and B23 measures them locally.
  - **Bots:**
    - credential stuffing is held back only by Supabase's per-IP limits (V114), and the leaked-password check needs Pro (V116);
    - sign-up bots can burn the email quota (V113).
    - CAPTCHA comes before public launch.
  - Until brand verification, the Google consent screen shows a domain rather than "Kitabo" (V118).
  - Someone holding the owner's unlocked phone could connect it to their own account, by sending their own code and tapping Yes. The message shows the other account's masked email, which is the warning.
  - A shared shop phone serves one person.
  - B19's chat setup code and its tests are removed or rewritten, and flows §8 changes.
- **Revisit if:**
  - owners struggle without an email address, or with passwords;
  - a person needs two numbers, or staff share one phone;
  - Meta starts requiring templates for replies inside the service window.

## Verification
B23 tests (local Auth with Confirm email on and Mailpit):
- sign-up with a password needs the emailed confirmation before a session exists; a Google-provider user (made with the admin API) gets through setup;
- setup creates exactly the profile, shop, owner membership, four consents, wallets plus cash, and audit rows for the JWT's user; a second call → 409; nothing in the body can name another user;
- connect:
  - the start stores hashes only;
  - one Yes from the bound sender links the number, and No doesn't;
  - a tap from another sender changes nothing;
  - a number connected elsewhere gets the message and nothing changes;
  - an expired, used or unknown code gets the uniform reply;
  - each limit allows N and blocks N+1;
  - status and disconnect behave as specified;
- an unknown number gets one reply per 24 h, its text is dropped and its media never fetched, and its rows are gone after 7 days;
- the fresh-session guard works on `password` and `oauth` sign-ins, and the admin guard is unchanged;
- captured logs never contain a code, an email address or a password;
- pgTAP: the new table is invisible to `anon` and `authenticated`, and the `web_signins` objects are gone;
- live on Frankfurt: the user's email attached and a reset mail received from the built-in mailer; Google sign-in; disconnect → reconnect on the user's phone.
