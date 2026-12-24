# Kitabo: status board

> Imported into every session by [CLAUDE.md](CLAUDE.md). **Current status only, under 8 KB.** A finished item leaves "Now". The Evidence cell is one short line; the full evidence is in the plan's Result. Status: `todo` · `in-progress` · `done` · `blocked`. Branch: `<id>-<slug>`.

## Now
- **Stage D** (worktree `d1-research-moodboard`, `main` merged in, not pushed): D1–D7 done. Gate D1 passed with direction A ([ADR-0024](docs/adr/0024-visual-direction-counter-book.md)); Gate D2 not passed. Screens are in the [Figma Design file](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA), pages `10`–`17`. **Next:** Gate D2, the user's yes or changes ([plan](plans/D-review.md) step 9). The 19 chosen faults are fixed ([what changed](design/review/report.md)).
- **Backend:** B23 is on `main` ([PR #32](https://github.com/AaronFrancis05/Kitabo/pull/32), merged 2026-12-23), live on Preview and Frankfurt (31 migrations); its screens are F04 and F13. **Next: B24** (Monday summary).
- **B23 follow-ups, now due:** remove `TERMS_URL`/`PRIVACY_URL` from Vercel; a migration to drop 10 unused B19 function pairs (ask first). Before outside sign-ups: Q51, Q52, a CAPTCHA and a contact address for "delete my data" (L4).
- **Bot bug found in D7:** an unbalanced statement's summary asks for answers Kitabo never asks for ([change 1](design/d7/copy-review.md)); not fixed.
- **Open:** Q46 (payments in non-statement PDFs are dropped; PDF rows carry no currency, so fix that first; plan it with Q53), Q48, Q49 (needs the eval gate). Sunbird is on Preview only until Q19. The Vault drain URL is empty (drain off). Meta's alias points at the B23 preview. B17's baseline waits for a paid key.

## Numbers
Stage D isn't on `main` yet, so each side keeps its own block. Once it is, go back to one sequence.
- **Stage D:** ADR 0024–0049, V122–V199, Q54–Q99, sessions 104–199. Next free: ADR-0031, V148, Q70, session 119.
- **Backend work started from `main` before that:** ADR 0050+, V200+, Q100+, sessions 200+.

## Waiting on the user
- **Gate D2:** approve the screens, or say what to change. Open report faults 10 (payment: Q12, Q18), 11 (help contact) and 12 (hidden numbers, "I'm not sure").
- D6: photos and film for the landing page, from its [shot list](design/d6/landing-copy.md).
- D7: click through [the six flows](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-42), above all flow 6.
- A domain for email and for publishing the Google app (Q51); a lawyer for Q9 and Q67 (L4); a paid Anthropic or Groq key (B17).
- 5 MTN + 5 Airtel statements (Q10), 20 receipt photos (Q11), a check of the Luganda number words (Q36).

## Last session
**2026-12-24 · session 118 · D-review steps 1–8, stopped at Gate D2.** The review found no P0, 12 P1, 21 P2, 7 P3. The user chose 19; all are fixed, with 5 new frames (170 in all). Audits 0, 959 figures right. **Not done:** no real user or screen reader has tried it. **Next:** step 9, the user's answer; then step 10.

## Feature registry

### Stage A and D: logic and design
| ID | Feature | Status | Plan | Evidence |
|---|---|---|---|---|
| A1–A7 | Design the logic (docs, ADRs, context layout) | done | — | Gate A passed 2026-12-14 (s6) |
| D1 | Research moodboard | done | [plan](plans/D1-research-moodboard.md) | 31 references kept |
| D2 | PRODUCT.md + 3 directions (Gate D1) | done | — | [PRODUCT.md](PRODUCT.md), ADR-0024 |
| D3 | Foundations | done | [plan](plans/D3-foundations.md) | contrast 39 pairs, 0 fail; tabular check moved to F01 |
| D4 | Icon system | done | [plan](plans/D4-icon-system.md) | audit 0 |
| D5 | Components | done | [plan](plans/D5-components.md) | audit 0 on 5 pages |
| D6 | Screens | done | [plan](plans/D6-screens.md) | 115 frames, audit 0; 835 figures, 0 wrong |
| D7 | WhatsApp flow prototypes | done | [plan](plans/D7-whatsapp-flows.md) | 46 frames, 44 links read back, audit 0; not yet played by a person |
| D-review | Critique + accessibility review (Gate D2) | in-progress | [plan](plans/D-review.md) | steps 1–8 (s118): [report](design/review/report.md); 8 page audits 0; 959 figures, 0 wrong; waiting at Gate D2 |

### Stage B: backend
| ID | Feature | Status | Plan | Evidence |
|---|---|---|---|---|
| B01 | Monorepo skeleton, env, /health, CI | done | [plan](plans/B01-monorepo-skeleton.md) | PR #1 |
| B02 | Local Supabase + pgTAP | done | [plan](plans/B02-local-supabase-pgtap.md) | PR #3 |
| B03 | Schema 1 + RLS | done | [plan](plans/B03-schema-1-rls.md) | PR #4 |
| B04 | Schema 2 + RLS | done | [plan](plans/B04-schema-2-rls.md) | PR #5 |
| B05 | Money, dates, tax calculator | done | [plan](plans/B05-domain-money-dates-tax.md) | PR #8; tax figures unverified (Q1–Q3, Q15) |
| B06 | API foundation | done | [plan](plans/B06-api-foundation.md) | PR #7 |
| B07 | Job system | done | [plan](plans/B07-job-system.md) | PR #9 |
| B08 | packages/ai client | done | [plan](plans/B08-ai-client.md) | PR #10; Anthropic live check open |
| B09 | MTN CSV parser + reconciliation | blocked | — | needs samples (Q10) |
| B10 | MTN PDF parser | blocked | — | needs samples (Q10) |
| B11 | Airtel CSV + PDF parsers | in-progress | [plan](plans/B11-airtel-pdf-parser.md) | PDF: PR #13, #24; CSV needs a sample (Q10) |
| B12 | Fallback line extractor | done | [plan](plans/B12-fallback-line-extractor.md) | PR #12; Anthropic live check open |
| B13 | Text/SMS extractors | done | [plan](plans/B13-text-sms-extractors.md) | PR #14, #15 ([SMS plan](plans/B13-sms-patterns.md)) |
| B14 | Image extractor (receipts) | blocked | — | needs 20 photos (Q11) |
| B15 | Categoriser + confidence | done | [plan](plans/B15-categoriser-confidence.md) | PR #16 |
| B16 | De-duplication and linking | done | [plan](plans/B16-dedup-linking.md) | PR #17 |
| B17 | Eval harness + CI gate | done | [plan](plans/B17-eval-harness.md) | PR #18; baseline deferred |
| B18 | WhatsApp webhook + Messenger | done | [plan](plans/B18-whatsapp-webhook.md) | PR #19, #20; live |
| B19 | Onboarding + consent | done | [plan](plans/B19-onboarding-consent.md) | PR #21; live; chat setup retired by B23 |
| B20 | Media pipeline → summary reply | done | [plan](plans/B20-media-pipeline.md) | PR #22; live |
| B21 | Review loop + learned rules | done | [plan](plans/B21-review-loop.md) | PR #23; live |
| Q44 | Reply latency | done | [plan](plans/Q44-reply-latency.md) | PR #25; 33.5 s live |
| B22 | Voice notes via Sunbird | done | [plan](plans/B22-voice-notes.md) | PR #31; live |
| B23 | Web accounts, Connect WhatsApp, admin TOTP | done | [plan](plans/B23-auth-otp.md) | PR #32; live; no web screens yet (F04, F13) |
| B24 | Monday summary job | todo | — | — |
| B25 | Monthly P&L + cash-flow PDF | todo | — | — |
| B26 | Loan pack + share links | todo | — | — |
| B27 | Billing + PaymentProvider | todo | — | — |
| B28 | Admin API | todo | — | — |
| B29 | Delete my data | todo | — | — |
| B30 | Sentry + PostHog + uptime | todo | — | — |

### Stage F: frontend (all `todo`, only after Gate D2; add a table row when one starts)
F01 tokens, fonts, icons · F02 UI primitives + preview route · F03 landing · F04 sign-in · F05 home · F06 transactions · F07 transaction detail + proof viewer · F08 needs-your-help queue · F09 reports · F10 tax · F11 loan pack + sharing · F12 team · F13 settings, language, delete data · F14 billing · F15 admin · F16 lender share page

### Stage L: launch hardening (all `todo`)
L1 security review · L2 load test · L3 backups + restore drill · L4 privacy policy + terms draft · L5 launch checklist · L6 Docker compose on VPS
