# ADR-0005: Web sign-in codes go through Supabase's Send SMS hook to a WhatsApp authentication template

- **Status:** superseded by [ADR-0022](0022-web-signin-starts-in-whatsapp.md) on 2026-12-22 (Q23 showed Auth reveals which numbers have accounts, V108); was accepted at Gate A, 2026-12-14
- **Date:** 2026-12-12
- **Feature(s):** B23 (built); B19 creates the accounts it signs in to
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- Owners sign in to the web dashboard with their phone number and a one-time code ([BUILD_PLAN](../BUILD_PLAN.md) §4). They already talk to Kitabo on WhatsApp. The sign-in flow is in [flows.md](../architecture/flows.md) §4; the threats are in [threat-model.md](../security/threat-model.md) (SEC-04, SEC-10, SEC-19, SEC-21, SEC-41).
- Facts ([facts.md](../facts.md) → Verified facts):
  - The Send SMS hook replaces Supabase's built-in SMS sending. Supabase lists "alternate messaging channels such as WhatsApp" as a use.
  - The hook receives `user` (the User object, including `phone`) and `sms` (which includes the OTP). It does **not** receive the browser's IP address.
  - HTTP hooks are signed in the Standard Webhooks format: headers `webhook-id`, `webhook-timestamp` and `webhook-signature`. Supabase says to verify them with the Standard Webhooks libraries. This answers **Q5**.
  - Supabase's own phone login supports WhatsApp only through the Twilio and Twilio Verify providers.
- Still open:
  - **Q6:** the price of a WhatsApp authentication message in Uganda, and how long Meta takes to approve the template;
  - **Q20:** which OTP expiry and attempt limits Supabase lets us set;
  - **Q23:** what `signInWithOtp({ shouldCreateUser: false })` returns for a number with no account. If Auth itself answers differently, the hook can't hide whether an account exists.

## Decision
1. **Endpoint:** `POST /hooks/send-sms`, in `apps/api/src/system/hooks/send-sms.ts`. It is a system path, so it may use the service-role key (SEC-24).
2. **Verify before reading:**
   - verify the signature over the **raw** body with the `standardwebhooks` library and the hook secret. The secret is read from env and checked by Zod at boot;
   - reject a stale timestamp, using the library's tolerance;
   - anything unsigned, badly signed or stale gets 401, and nothing is sent (SEC-19). The body is parsed only after it is verified.
3. **Who gets a code:**
   - normalise `user.phone` to E.164, compute its HMAC and look up a profile with an active membership;
   - **member:** send the WhatsApp **authentication template** with a copy-code button, through the `Messenger` adapter. The message holds the code only: no name and no business name;
   - **anyone else:** send nothing;
   - **both cases return 200** (SEC-21).
   - If Meta rejects the send for a member, the hook still returns 200, logs the error and alerts the admin. The owner taps "Resend" after the cool-down. One failure path therefore can't reveal which numbers have accounts.
4. **Accounts are created only by WhatsApp onboarding** (B19), from system code, after consent. The web calls `signInWithOtp({ phone, shouldCreateUser: false })` and always shows the same screen: "If this number uses Kitabo, we sent a code on WhatsApp." It shows that screen whatever Auth returns (**Q23**).
5. **Rate limits:**
   - **per phone:** checked in the hook with SEC-04's Postgres limits, before anything is sent;
   - **per IP:** Supabase Auth's own limits (**Q20**), because the hook never sees the browser's IP. This corrected flows.md §4 and threat-model TB3 at Gate A, which had the hook limit per IP.
6. **The code is never logged.** The logger redacts `sms.otp` and the template parameters. A test checks the captured logs.
7. **Session hardening stays as planned:**
   - a new web sign-in sends a WhatsApp notice, and sensitive actions need a session under 15 minutes old (SEC-10);
   - admin needs TOTP at `aal2` plus a server-set `admin` claim (SEC-41).

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Send SMS hook → our API → WhatsApp authentication template (chosen)** | One channel and one WhatsApp number for the whole product; owners get the code in the app they already use; no SMS vendor; Supabase still handles expiry, attempts and sessions | Depends on Meta template approval and price (Q6); a WhatsApp outage blocks web sign-in |
| B. Supabase's built-in SMS providers | No hook code | Another vendor and bill; SMS delivery and price in Uganda not checked; the code arrives somewhere other than the conversation owners use |
| C. Supabase's WhatsApp channel through Twilio (verified to be the only built-in WhatsApp route) | No hook code | Adds Twilio as a processor of owners' phone numbers; a second WhatsApp sender next to our own Meta number |
| D. Email magic link or email code | No Meta dependency | Assumes owners use email regularly. That is not measured, and the product is built on the phone number |
| E. Our own OTP table and token minting | Full control | We'd rebuild expiry, attempts and sessions, and the tokens would no longer be Supabase's, so ADR-0004's RLS path breaks |

## Consequences
- **Good:**
  - No SMS provider in the stack.
  - The hook's checks are ours and testable.
  - Unknown numbers never receive a message.
- **Bad / accepted risks:**
  - No sign-in fallback while WhatsApp or Meta is down. The bot keeps working, because it doesn't need a web session.
  - SIM swap or WhatsApp re-registration can take over a login. SEC-10's notice and the 15-minute rule for sensitive actions limit the damage.
  - If Q23 shows that Auth itself reveals unknown numbers, neutrality in the hook isn't enough. That needs a follow-up decision in B23.
- **Revisit if:**
  - Q6 shows authentication templates cost more than SMS for Uganda;
  - Meta delivery failures exceed 2% of codes in a month;
  - Q23 shows account existence leaks through Auth.

## Verification
B23 tests:
- unsigned, badly signed and stale calls get 401, and the `Messenger` mock sends nothing;
- a member's number gets exactly one template carrying the code;
- an unknown number gets 200 and nothing is sent;
- a Meta error for a member still returns 200 and raises an admin alert;
- the per-phone limit allows the limit and blocks limit + 1;
- captured logs never contain the code;
- end to end against local Supabase with the hook configured: request a code, verify it, get a session;
- the answer to Q23 is recorded in docs/facts.md.
