# ADR-0054: The web server calls the API and keeps the session; only the password goes from the browser to Supabase

- **Status:** accepted 2026-12-24 (user); replaces [ADR-0023](0023-web-accounts-connect-whatsapp.md) Decision §2 only
- **Date:** 2026-12-24
- **Feature(s):** F04 (F05–F16)
- **Deciders:** user + Claude session 210

## Context
- ADR-0023 §2 has the browser sign people in with supabase-js and hold the session in `@supabase/ssr` cookies. SEC-09 wants session cookies HttpOnly, so browser code can't read them. Both can't hold. Supabase's guide leaves HttpOnly off because its browser client needs the refresh token ([V254](../facts.md)).
- A page may carry 20 KB of our own JavaScript ([ADR-0052](0052-page-speed-budget.md)). Supabase's sign-in client alone is 25 KB (V237).
- Pages arrive as finished HTML after about 2 s on slow 3G, and the JavaScript after 5 to 7 s (F02). Web and API both run in Frankfurt.
- Supabase counts password sign-ins, wrong ones included, together with refreshes, per IP address. A server that calls it for everyone spends one shared allowance, unless it sends the visitor's address, which needs the secret key (V250). `apps/web` must not hold that key (invariant 2).

## Decision
The browser talks only to our web server, with one exception: a password goes straight from the browser to Supabase Auth.

1. **The API is called by the web server only,** with the person's access token. The page guard and every action check the session themselves; the proxy only refreshes it.
2. **Password sign-in:** the browser gets a session from Supabase and hands it over once. Our server has Supabase check it, then stores it in a cookie: HttpOnly, Secure, SameSite=Lax. The browser keeps nothing. The sign-in client loads on first use of the form.
3. **Everything else runs on our server:** sign-up, reset email, Google, email links (PKCE), new password, refresh, sign-out.
4. **A busy or broken Supabase never signs anyone out.** The cookie goes only when Supabase says the session is gone (V253).
5. Code that touches the session lives in `apps/web/src/server/` and is marked `server-only`.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Web server calls the API; password direct (chosen)** | Scripts can't read the session; little JavaScript; figures arrive with the page; each person's wrong passwords count against their own address | One more hop; the web server runs for every page; password sign-in needs JavaScript |
| B. Browser calls the API | No web server work | Session readable by any script; 25 KB on every page; figures wait for the JavaScript |
| C. The web server signs people in too | No sign-in code in the browser; works without JavaScript | One person guessing passwords can block sign-in and refresh for everyone |
| D. Sign-in goes through `apps/api`, which may hold the secret key | Counts the right address, no browser code | The API must trust an address our web server reports, and proving that needs a secret in `apps/web` |

## Consequences
- **Good:** SEC-09 can be met. The API needs no change to be called this way: a request with no `Origin` header is already accepted, and its CORS rule is now a spare lock.
- **Bad / accepted risks:**
  - Refreshes, code exchanges, sign-ups and reset emails share our server's allowance. Someone can use it up; people stay signed in but wait (Q115).
  - Email links must be opened in the browser that asked for them (V252).
  - The browser holds the session for a moment during a password sign-in. A script fault on that page could steal the password itself anyway.
- **Revisit if:** the shared allowance is hit in practice (L2), or custom SMTP unlocks the email templates, which allows links that work in any browser (V251).

## Verification
F04: cookie flags read from the response; a script on the page can't read the session; a 429 on refresh keeps the cookie; a forged session is refused and not stored; `apps/web` parts that import `src/server` from the browser fail the build.
