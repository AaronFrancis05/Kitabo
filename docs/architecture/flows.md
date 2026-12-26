# Flows and state machines (A3)

> Status: **approved at Gate A (2026-12-14)**. These Mermaid diagrams are the source of truth, and any change is made here first. Table and field names are defined in [domain.md](domain.md).
>
> **FigJam review board:** [Kitabo: System design (Stage A)](https://www.figma.com/board/7bbxr5Yb5pv5OzlnRWIW6n), diagrams 01–15. The board versions are simplified to fit FigJam's Mermaid subset: no notes, no `alt`/`loop` blocks, and the ERD split in two. Where they differ, this file wins.

## 1. System context
```mermaid
flowchart LR
  subgraph People
    OWNER[Shop owner / staff<br/>WhatsApp]
    BROWSER[Owner / accountant<br/>browser]
    LENDER[Lender<br/>browser, no account]
    ADMIN[Kitabo admin<br/>browser + TOTP]
  end
  subgraph Vercel["Vercel (prototype) / Docker on VPS (later)"]
    WEB[apps/web<br/>Next.js: no secrets]
    API[apps/api<br/>Hono: REST, webhooks, hooks, worker]
  end
  subgraph Supabase["Supabase (EU region)"]
    AUTH[Auth<br/>web accounts: email + password, Google]
    PG[(Postgres + RLS<br/>pgmq, pg_cron, pg_net, Vault)]
    ST[(Storage<br/>private buckets)]
  end
  META[Meta WhatsApp<br/>Cloud API]
  CLAUDE[Claude API<br/>Haiku 5.5 / Sonnet 5.5]
  SUNBIRD[Sunbird AI<br/>speech to text]
  PAY[Payment provider<br/>MoMo / aggregator]

  OWNER <--> META
  META -- "webhook (HMAC signed)" --> API
  API -- "send / templates" --> META
  BROWSER --> WEB
  LENDER --> WEB
  ADMIN --> WEB
  WEB -- "JWT (user) / share token" --> API
  WEB -. "sign-up, sign-in, reset only" .-> AUTH
  API -- "admin: read email, grant admin (system/**)" --> AUTH
  API -- "user-scoped client (RLS)" --> PG
  API -- "service role: system/** only" --> PG
  API --> ST
  PG -- "pg_cron → pg_net, HMAC + timestamp" --> API
  API --> CLAUDE
  API --> SUNBIRD
  API <--> PAY
```

## 2. Inbound WhatsApp message → books → reply
```mermaid
sequenceDiagram
  autonumber
  participant U as Owner (WhatsApp)
  participant M as Meta Cloud API
  participant W as api /webhooks/whatsapp
  participant DB as Postgres (pgmq)
  participant WK as Worker (same handlers)
  participant S as Storage
  participant AI as packages/ai → Claude
  U->>M: sends statement PDF / photo / voice / text
  M->>W: POST event + X-Hub-Signature-256
  W->>W: verify HMAC over raw body (constant time). Bad → 401, log, stop
  W->>DB: insert inbound_messages (unique wa_message_id). Duplicate → 200, stop
  W->>DB: pgmq.send('ingest', {inbound_message_id})
  W-->>M: 200 OK (< 1 s)
  W->>WK: waitUntil(drain) fast path
  Note over DB,WK: Safety net: pg_cron every 5 s, only if a job is due (ADR-0020) → signed POST /internal/jobs/drain
  WK->>DB: pgmq.read('ingest', vt=120s)
  WK->>M: GET media URL (expires in minutes, Q6)
  WK->>S: copy bytes → private bucket, sha256
  opt the whole text is a question about the books (B31)
    WK->>DB: owner_facts: the sender's own shop, owner only, confirmed rows
    WK->>M: one answer, key qa:inbound id. Stop: no source, no job, no model
  end
  WK->>DB: sources row (unique business_id+sha256). Duplicate → "Already have this"
  WK->>DB: pgmq.send('extract', {source_id}); pgmq.delete('ingest', msg)
  WK->>DB: pgmq.read('extract')
  alt known statement format
    WK->>WK: deterministic parser + reconciliation
  else image / unknown layout / text
    WK->>AI: structured extraction (Haiku → Sonnet retry)
    AI-->>WK: JSON → Zod check (fail twice → review queue)
  end
  WK->>WK: categorise (rules → model), dedupe, confidence
  WK->>DB: transactions + transaction_sources (one DB transaction)
  WK->>DB: pgmq.send('notify', {batch summary})
  WK->>M: one reply ≤ 600 chars (+ up to 3 buttons for unsure items)
  M->>U: "I read 1 upload and found 27 payments. Your statement balances: the opening and closing balances match the payments. 1 payment needs your answer before it goes in your books."
```
**Reports (B25):** "report November" is matched with the questions below. The owner gets the month's PDF (§15) with the profit in its caption; a replay sends nothing, and staff are refused.

**Questions (B31):** a typed question is matched in code before anything is stored. A voice note is matched on its transcript, before the model. When the model labels a message `question_about_books` or `other`, the owner gets the help reply, and `correction` gets its own reply; the label only picks fixed words (invariant 10). A message with an amount or any unknown word is never a question, so it is booked as usual. Staff and accountants get a refusal with no figure.

The reply above is the bot's real wording. The copy review is [copy-review.md](../../design/d7/copy-review.md), and every reply can be clicked through on Figma page [`17 Prototypes`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-42) (D7).

## 3. Review loop (an unsure item)
```mermaid
sequenceDiagram
  autonumber
  participant U as Owner
  participant M as Meta
  participant API as api
  participant DB as Postgres
  API->>DB: review_next: oldest queued question → asked
  API->>M: "UGX 80,000 from 2567XXXXX123 on 3 Mar. I think it's a Sale. Right?" [Yes] [No, change] [Not mine]
  U->>M: taps [No, change]
  M->>API: webhook (button id = rv:question id:c, signed)
  API->>DB: question belongs to the sender's business + contact, step guess, txn still needs_review → step change
  API->>M: "What was it?" [Sale] [Loan] [My own money]
  U->>M: taps [My own money]
  API->>DB: same checks; kind=capital_in, status=confirmed, corrections + audit_log
  API->>DB: 2nd same answer for this counterparty, no rule, no decline? → offer rule
  API->>M: "Got it. Always treat money from this number as your own?" [Yes] [No]
  U->>M: taps [Yes]
  API->>DB: categorization_rules (created_from_correction_id) + audit_log
  API->>M: next question (one at a time, ≤ 10 per summary)
```
[Yes] confirms the guess in one tap; [Not mine] rejects the row. A rule is created only on [Yes] ([ADR-0019](../adr/0019-review-loop-confirm-guess-rules-on-yes.md)). Rows of an unreconciled statement are never asked one by one.

## 4. Web account, setup and Connect WhatsApp (ADR-0023)
```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant W as Web server (apps/web)
  participant A as Supabase Auth
  participant API as api (REST)
  participant O as Owner's WhatsApp
  participant M as Meta Cloud API
  B->>W: sign up (email, password), or Continue with Google
  W->>A: signUp, or a redirect to Google (PKCE; the verifier stays in a cookie)
  A-->>W: the mailed link or Google comes back to /auth/callback with a code → session, HttpOnly cookie
  Note over B,A: Later sign-ins: the browser sends the password to Auth and hands the session to W, which checks and stores it (ADR-0054)
  B->>W: shop name, wallets, consent
  W->>API: POST /v1/account/setup {consent version, shop name, wallets}
  API->>API: verify JWT → one transaction: profile (no phone), shop, owner membership, 4 consents, wallets + cash, audit
  W->>API: POST /v1/whatsapp/connect {business_id} (sign-in < 15 min, owner or staff, no number yet)
  API-->>W: code XXXX-XXXX (hash stored, valid 10 min), wa.me link "Connect XXXX-XXXX"
  B->>O: open wa.me (or type the code)
  O->>M: owner sends it
  M->>API: webhook (signature verified first)
  alt code pending and this number not connected
    API->>M: buttons "Connect this WhatsApp to a•••@gmail.com (shop X)? [Yes, connect] [No]"
    O->>M: taps Yes
    M->>API: button reply (must come from the same number)
    API->>API: link number ↔ person ↔ shop; phone hash + mask on the profile; audit
    API->>M: "Connected. Send a statement, a receipt photo or a voice note."
  else number already connected
    API->>M: "already connected", or "connected to another account; disconnect it there first"
  else unknown, expired, used or declined code
    API->>M: one uniform "That code didn't work. Get a new one on the Kitabo web page."
  end
  W->>API: GET /v1/whatsapp/connect/{id}, while the page is on screen → waiting / confirming / connected / declined / expired
  W->>API: later requests with the access token → verify JWT (JWKS) → user-scoped DB client
  Note over B,API: Sensitive actions need a sign-in < 15 min (amr password, oauth or a mailed link), else sign in again. Admin routes need aal2 (TOTP), the admin role and TOTP < 8 h
```
Accounts are created **only** on the web, by Supabase Auth with Confirm email on (ADR-0023). The bot never creates accounts. A number with no link gets only a signup link (§8). Email goes through Supabase's built-in mailer (team addresses only, V113) until Kitabo has a domain and custom SMTP (Q51); Google sign-up sends no email.

## 5. Subscription payment
```mermaid
sequenceDiagram
  autonumber
  participant U as Owner
  participant API as api
  participant DB as Postgres
  participant P as Payment provider
  participant WK as Worker
  U->>API: "Pay for Kitabo" (WhatsApp button or web)
  API->>DB: payments(status=pending, provider_ref=uuid, amount from plan)
  API->>P: request-to-pay(provider_ref, amount, payer phone)
  P->>U: approval prompt on phone (PIN)
  P-->>API: callback (UNSIGNED: treated only as a hint)
  API->>DB: pgmq.send('payments', {payment_id}). Body is ignored
  par polling catches missed callbacks
    DB->>WK: verify job at +1, +5, +15, +60 min
  end
  WK->>P: GET status(provider_ref) with our credentials
  alt SUCCESSFUL and amount, currency, payer match
    WK->>DB: payment verified_at, subscription active, period extended, audit_log
    WK->>U: receipt message (utility template if outside 24 h)
  else FAILED or mismatch
    WK->>DB: payment failed, audit_log (mismatch → admin alert)
  end
  Note over API,DB: Pilot: admin "mark paid" with a reason and reference → same verified path, verified_by=admin
```

## 6. Loan pack share link
```mermaid
sequenceDiagram
  autonumber
  participant O as Owner
  participant API as api
  participant DB as Postgres
  participant S as Storage
  participant L as Lender browser
  participant WEB as apps/web /s/[token]
  O->>API: create share (report or loan pack, recipient label, email if known, expiry)
  API->>DB: consents(kind=share_lender, version) + reports snapshot
  API->>S: render watermarked PDF (recipient, date, link id)
  API->>API: token = 32 random bytes; store sha256(token) only
  API-->>O: URL shown once (copy / forward on WhatsApp)
  O->>L: forwards the link
  L->>WEB: GET /s/{token}
  WEB->>API: GET /share/{token} (server side, no cache)
  API->>DB: lookup by hash; check revoked, expired, max_views; rate limit per IP
  API->>DB: share_link_access(outcome)
  alt ok
    API-->>WEB: summary JSON + 60 s signed PDF URL
    WEB-->>L: noindex page, "Shared by <business> on <date>, expires <date>"
  else revoked or expired
    API-->>WEB: 410
    WEB-->>L: neutral "This link is no longer active"
  end
  O->>API: revoke → revoked_at = now() → next open returns 410
```

## 7. Job drain (pgmq + pg_cron)
```mermaid
sequenceDiagram
  autonumber
  participant CRON as pg_cron (every 5 s, if a job is due)
  participant NET as pg_net
  participant D as api /internal/jobs/drain
  participant Q as pgmq queues
  CRON->>NET: http_post(body={ts, nonce}, header X-Kitabo-Signature=HMAC(secret from Vault))
  NET->>D: POST
  D->>D: verify HMAC; |now - ts| ≤ 60 s; nonce unused (replay table, 5 min TTL)
  loop until time budget spent (Q17) or queues empty
    D->>Q: read(queue, vt, batch)
    D->>D: run handler (idempotent by key)
    alt success
      D->>Q: delete(msg)
    else failure and read_ct < 3
      D->>Q: set_vt(msg, backoff 30 s · 4^(read_ct-1))
    else failure and read_ct ≥ 3
      D->>Q: archive(msg) + job_failures row + admin WhatsApp alert
    end
  end
```

## 8. WhatsApp number state machine (ADR-0023)
```mermaid
stateDiagram-v2
  [*] --> unknown: first message from a number with no link
  unknown --> unknown: any message: text dropped, media never fetched; signup link at most once per 24 h
  unknown --> [*]: never connected: its ids are deleted after 7 days
  unknown --> confirming: a valid Connect code sent from this number (code bound to its BSUID)
  confirming --> connected: "Yes, connect" from the same number while the code is valid
  confirming --> unknown: "No", or the code expires (10 min)
  connected --> connected: documents, questions, commands (uploads go to the linked shop)
  connected --> unknown: disconnected from the web
  connected --> deleting: "delete my data" or "delete my account" + confirmation (B29)
  deleting --> connected: owner cancels within 3 days (ADR-0027)
  deleting --> [*]: done within 7 days, lenders told (SEC-49), audit entry kept
  note right of unknown
    Consent, shop name and wallets are set on the web (ADR-0023),
    so nothing from a number is processed before it is connected.
    One person has at most one number; a number belongs to one person.
  end note
```
Until ADR-0023, B19 ran consent, shop name and wallets in the chat (`new_number` → `consent_pending` → `business_name` → `wallets` → `first_upload`). That path is retired.

## 9. Transaction state machine
```mermaid
stateDiagram-v2
  [*] --> needs_review: confidence < 0.8 or a hard rule
  [*] --> confirmed: confidence ≥ 0.8 and no hard rule
  needs_review --> confirmed: owner / accountant answers
  needs_review --> rejected: owner says "not mine" / duplicate
  confirmed --> needs_review: owner reopens
  rejected --> needs_review: owner undoes
  needs_review --> merged: dedupe match
  confirmed --> merged: dedupe match
  merged --> [*]
  note right of merged
    merged_into_id set; sources moved;
    excluded from all totals; kept for proof
  end note
```

## 10. Source (uploaded file) state machine
```mermaid
stateDiagram-v2
  [*] --> received
  received --> stored: media copied, sha256 unique
  received --> duplicate: sha256 already seen
  stored --> needs_password: encrypted PDF
  needs_password --> stored: password given (used in memory, never stored)
  stored --> extracting
  extracting --> extracted: rows written
  extracting --> failed: 3 attempts failed → admin queue
  extracted --> purged: retention date passed (raw file deleted, rows kept)
  failed --> extracting: admin retry
  duplicate --> [*]
  purged --> [*]
```

## 11. Job state machine (pgmq message)
```mermaid
stateDiagram-v2
  [*] --> queued: pgmq.send
  queued --> running: read (visibility timeout)
  running --> done: handler ok → delete
  running --> retry_wait: error, read_ct < 3 → backoff
  retry_wait --> running: visible again
  running --> dead: error, read_ct ≥ 3 → archive + job_failures + alert
  dead --> queued: admin retry
  done --> [*]
```

## 12. Subscription state machine
```mermaid
stateDiagram-v2
  [*] --> trialing: onboarding complete
  trialing --> active: payment verified
  trialing --> expired: trial ends, no payment
  active --> active: renewal verified
  active --> past_due: period end, no verified payment
  past_due --> active: payment verified
  past_due --> grace: 3 days
  grace --> active: payment verified
  grace --> expired: grace ends (7 days)
  expired --> active: payment verified
  active --> canceled: owner cancels (runs to period end)
  canceled --> expired: period end
  note right of expired
    Read-only. Export and "delete my data"
    still work. New documents are politely
    refused, with a pay link.
  end note
```
Trial length, price, grace length and reminder timing are product decisions to confirm before B27 **(Q18)**.

## 13. Share link state machine
```mermaid
stateDiagram-v2
  [*] --> active: created (token shown once)
  active --> expired: expires_at passed
  active --> exhausted: max_views reached
  active --> revoked: owner revokes
  expired --> [*]
  exhausted --> [*]
  revoked --> [*]
```

## 14. Monday summary state machine (B24, ADR-0050)
```mermaid
stateDiagram-v2
  [*] --> queued: Monday 08:00–12:00 shop time, weekly_enqueue (one row per shop and week)
  queued --> sent: Meta accepted the template (weekly_finish)
  queued --> skipped: quiet, off, no_opt_in, no_link or late (after 20:00 Monday)
  queued --> failed: a template or payment error, never retried
  sent --> [*]
  skipped --> [*]
  failed --> [*]
```
- `weekly_summaries(business_id, week_start)` holds the row, and only the `private.weekly_*` functions move it. The figures are stored before the first send, so a retry sends the same numbers.
- The job is `weekly.summary {business_id, week_start}` on the `scheduled` queue. Delivery after `sent` is tracked on `outbound_messages`, as for every message.
- **STOP** and **START**, typed by the owner, set `businesses.weekly_summary_enabled` (audited). The **Answer now** button starts the review loop (§3).

## 15. Monthly report and comment state machines (B25, ADR-0051)
**The report.** One row per shop, type, period and `inputs_hash`.
```mermaid
stateDiagram-v2
  [*] --> rendering: someone asks, and no row has this hash (report_begin)
  rendering --> rendering: a retry finds the same row and path
  rendering --> ready: the PDF is stored (report_ready)
  ready --> [*]
```
- Asking again with the same figures returns the `ready` row and its file. Changed figures start a new row; the old one stays `ready`.
- Two requests at once: the unique key lets one row win, and both serve it.
- A `rendering` row is never served. Delivery on WhatsApp is tracked on `outbound_messages`, as for every message.

**The comment.** One row per shop and month. It exists only while `REPORT_COMMENT_ENABLED` is on.
```mermaid
stateDiagram-v2
  [*] --> submitting: the 1st of the month, for the month just finished (report_comment_begin)
  submitting --> submitted: the batch exists and its id is saved (report_comment_submitted)
  submitting --> failed: the batch can't be created
  submitted --> ready: the text passes every check in code (report_comment_finish)
  submitted --> rejected: refused, cut off, invalid, a digit, an unknown placeholder or a refused word, or the figures changed
  submitted --> failed: the batch errored, was canceled or expired, or no answer came in 48 hours
  ready --> [*]
  rejected --> [*]
  failed --> [*]
```
- Over the AI spend cap, the job waits until 00:00 Kampala (ADR-0013) and no row is written yet.
- Two jobs move the row: `reports.comment_submit`, then `reports.comment_collect`, which looks every 30 minutes. While the switch is off they have no handler, so they wait. Nothing queues the first one yet (ADR-0051 §5).
- There is no second attempt. A report whose figures no longer match the comment's `facts_hash` has no comment.
- Only the `private.report_*` functions move either row.

## Open questions raised here
- **Q17:** the function time budget for `/internal/jobs/drain` on Vercel (max duration on the current plan), which sets the drain batch size.
- **Q18:** trial length, price in UGX, grace period and reminder schedule.
