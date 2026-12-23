# ADR-0022: Web sign-in starts in WhatsApp: code from the browser, single-use link back, bound to that browser

- **Status:** superseded by [ADR-0023](0023-web-accounts-connect-whatsapp.md) on 2026-12-22 (user, sessions 89–90: accounts start on the web). Was: accepted 2026-12-22 (session 86); supersedes [ADR-0005](0005-otp-via-send-sms-hook-whatsapp.md)
- **Date:** 2026-12-22
- **Feature(s):** B23 (built); F04 (sign-in screen and `/auth/wa` route); later B26, B29, F12 attach the fresh-session guard
- **Deciders:** user + Claude sessions 85 (probe, direction), 86 (probe, design)

## Context
- ADR-0005 had the web ask for a phone number and send the code through Supabase's Send SMS hook. It said to revisit if Supabase Auth itself revealed which numbers have accounts. It does: for a number with no account, `POST /auth/v1/otp {phone, create_user:false}` returns 422 `otp_disabled` in 4–17 ms without calling the hook. A known number gets 200 in 49–168 ms, and only a known number can hit the 429 cool-down ([V108](../facts.md)). The hook can't hide this. **Q23** is answered.
- The user decided in session 85 that web sign-in starts in WhatsApp, so the web never asks for a phone number.
- Supabase can mint a session for an existing user without sending anything. Admin `generate_link {type:"magiclink", email}` returns a `hashed_token`, and the public `verify {type:"magiclink", token_hash}` turns it into a normal session (`aal1`, `amr` method `otp`, refresh token). The token is single-use, a newer one voids the older one, and it expires on `auth.email.otp_expiry`. All of this still works with the email provider and signup both turned off ([V111](../facts.md)). Our Auth users have synthetic emails `<id>@wa.kitabo.invalid` ([V91](../facts.md), B19), so no mail is ever sent.
- Trap: `generate_link` creates a user for an unknown email, even with signup off ([V111](../facts.md)).
- The owner messages the bot first, so the reply falls inside the 24 h customer-service window and can be free-form text ([V85](../facts.md)). No authentication template is needed, so **Q6** no longer blocks sign-in.
- Inbound webhooks are already verified before parsing (SEC-01, invariant 11), and the sender is resolved to a profile through ADR-0018.

## Decision
The browser asks Kitabo for a short code and gets a browser secret with it. The owner sends the code to the bot from their own WhatsApp. The bot replies with a single-use link. That link signs in only the browser that holds the secret, and at that moment Kitabo mints a 60-second Supabase `token_hash` for the user it looked up itself.

1. **Start** (`POST /v1/auth/wa/start`, no session needed, limited per IP with `private.rate_limit_hit`):
   - creates a `private.web_signins` row;
   - returns: `request_id`; an 8-character code in Crockford base32, shown as `XXXX-XXXX` (about 40 bits); a `wa.me` link with "Sign in XXXX-XXXX" pre-filled; a 32-byte browser secret; and `expires_at` (**code valid 10 min**);
   - stores only SHA-256 hashes of the code and the secret;
   - the web keeps the secret in an HttpOnly, Secure, SameSite=Lax cookie on its own origin (F04). It is never in the URL or in `localStorage`.
2. **Claim** (inbound WhatsApp text, after signature verification):
   - a deterministic match on the code pattern runs before any AI step;
   - the sender must have a Kitabo account with an **active membership in any role**;
   - the first valid claim ties the row to that `user_id` and issues a 32-byte link token (hash at rest), **valid 5 min, single use**;
   - at most **5 links per account per 15 min**;
   - the bot replies in free-form text, under 600 characters, with `preview_url: false`. The token sits in the URL fragment (`/auth/wa#t=…`), so it never reaches server logs or a Referer header. The message says which code it signs in, warns never to share the link, and says to ignore it if this wasn't them.
3. **Unknown sender or non-member:** the message goes on to normal handling, so they get the bot's usual reply for their state (for example onboarding) and never "no account". **A member whose code is unknown, expired or already used** gets one uniform reply: "That sign-in code didn't work. Start again on the Kitabo web page." Because the reply is the same in every case, it gives no oracle for guessing codes. In all these cases the browser keeps showing "waiting" until its code expires. Nothing outside the sender's own chat reveals whether an account exists (SEC-21).
4. **Status** (`POST /v1/auth/wa/status {request_id, browser_secret}`): returns `waiting`, `link_sent` or `expired`, so the screen can react. Only the holder of the secret can read it.
5. **Redeem** (`POST /v1/auth/wa/redeem {link_token, browser_secret}`):
   - in one transaction: the link exists, is unused and unexpired, and its browser-secret hash matches (constant-time compare). Then it is marked `redeemed`;
   - after that: `getUserById(user_id)` → `generate_link` for **that user's stored email only** → return `{token_hash, type:"magiclink"}` once;
   - errors: a link opened in a browser without the matching secret → `link_other_device`; anything else → `link_invalid`;
   - a GET of the link page never redeems, so WhatsApp's or a browser's link-preview fetch can't use the link up;
   - the web then calls `supabase.auth.verifyOtp({token_hash, type})`, and the session lands in the web's `@supabase/ssr` cookies (F04).
6. **Auth configuration** (local and hosted):
   - phone provider off; email provider off; `enable_signup` off;
   - `auth.email.otp_expiry` = 60 s, because a `token_hash` is minted only at redeem and used at once;
   - TOTP MFA enrol and verify on.
   - Accounts are still created only by WhatsApp onboarding (B19), from system code.
7. **Session hardening:**
   - a session older than 15 minutes can't do sensitive actions (share link, export, delete, team changes). The age is read from the JWT's `amr` `otp` timestamp. To re-authenticate, the owner runs the WhatsApp flow again (SEC-10);
   - **there is no separate "new sign-in" notice:** the bot's link message is the notice, and it reaches the same chat a notice would;
   - admin needs `aal2` (TOTP), `app_metadata.role = "admin"` set only by the secret-key script, and a TOTP check less than 8 h old (SEC-41).
8. **Never stored or logged:** the code, the browser secret, the link token and the `token_hash`. Only their hashes are stored. The logger redacts the request bodies of these routes, and tests capture the logs to check.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Code from the browser → WhatsApp → single-use link bound to the starting browser (chosen)** | The web never takes a phone number, so there's nothing to enumerate; a phished code is useless (the link works only in the owner's own browser); a free-form reply in the 24 h window, so no template approval or price (Q6); Supabase still issues and refreshes the sessions (ADR-0004's RLS path holds) | Starting on a laptop and tapping the link on a phone doesn't work: "open it on the device where you started". Depends on which browser WhatsApp opens links in (Q50) |
| B. Same as A, but approval with a "Yes, sign me in" button, any device | Works across devices | Phishable like device-code flows: an attacker shows the owner a code, the owner sends it and taps Yes, and the attacker's browser is signed in |
| C. Keep ADR-0005 (phone + OTP through the Send SMS hook) | Familiar screen; ADR already accepted | Auth reveals which numbers have accounts (V108); needs an authentication template (Q6); stores the raw phone in `auth.users` |
| D. Phone + OTP behind our own API in front of Auth | Could make the responses neutral | Auth's public `/otp` endpoint stays reachable with the publishable key, so the leak remains; we'd also rebuild code expiry and attempt limits |
| E. Our own token minting (no Supabase session) | Full control | Tokens would no longer be Supabase's, so ADR-0004's RLS path breaks (as in ADR-0005 option E) |

## Consequences
- **Good:**
  - Account existence never shows on the web. Phone auth, the Send SMS hook, `standardwebhooks`, the authentication template and the raw phone in `auth.users` all go.
  - Sign-in needs no template approval and costs no template fee.
  - The sign-in message itself tells the owner a sign-in is happening.
- **Bad / accepted risks:**
  - Cross-device sign-in isn't supported: start and open the link on the same device. On desktop, WhatsApp Web or Desktop opens the link in the default browser.
  - Q50: if WhatsApp on a phone opens links in an in-app browser, that browser lacks the cookie, so mobile sign-in fails. This must be checked live before F04 ships.
  - Whoever holds the owner's unlocked phone, or a re-registered WhatsApp account (SIM swap), can sign in. That was true under ADR-0005 too. The 15-minute rule limits sensitive actions.
  - An owner talked into forwarding the link gives nothing away unless they also hand over the browser.
  - Login CSRF (signing a victim into the attacker's account) would need the code shown on the victim's screen.
  - A WhatsApp or Meta outage blocks web sign-in. The bot itself keeps working.
- **Revisit if:**
  - Q50 shows mobile WhatsApp keeps links in an in-app browser;
  - F12 needs members without WhatsApp (accountants, SACCO officers) to sign in;
  - Meta starts requiring templates for login links inside the service window.

## Verification
B23 tests:
- start returns a code and a secret, and the stored row holds only hashes;
- a member's claim produces exactly one reply carrying the link; a non-member, unknown sender, expired or reused code produces no link, and the browser status stays `waiting`;
- redeem with the right secret gives a `token_hash` that `verifyOtp` turns into a session that passes `/v1`. A second redeem → `link_invalid`; the wrong secret → `link_other_device`; after 5 min → `link_invalid`;
- `generate_link` is never called with an email we didn't read from `getUserById`;
- the per-IP start limit and the per-account link limit allow N and block N+1;
- captured logs never contain the code, the secret, the link token or the `token_hash`;
- the fresh-session guard and the admin guard (`aal2`, role, 8 h) pass and fail as specified;
- end to end against local Supabase with email, phone and signup off.
