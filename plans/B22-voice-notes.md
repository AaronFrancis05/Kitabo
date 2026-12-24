# B22 · Voice notes via Sunbird

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Plan B22 (voice notes via Sunbird)."
**Builds on:** B13 (`text_llm`), B15 (confidence), B16 (dedupe), B20 (media pipeline), B21 (review loop, buttons), Q44 (drain) · **Gate:** none · **Branch:** `b22-voice-notes`

## Goal

An owner records a WhatsApp voice note in Luganda or English ("Nguze sukaali wa 45,000") and Kitabo adds the payment to the books, with the clip as its proof. Kitabo asks for the language once, then remembers it. Every payment from a voice note waits for the owner's "Yes" before it counts. If Kitabo can't hear the note, or hears no amount in digits, it says so and asks the owner to type it.

## Out of scope

- Number words in typed messages: only voice notes use the reader (D12).
- Languages other than Luganda and English; one note that mixes both is sent as the saved language.
- Audio that isn't an OGG/Opus voice note (MP3, M4A, AAC, AMR files): refused with a reply.
- Correcting an amount inside the review question: B21 has no such step. The owner taps "Not mine" and types it.
- Playing the clip in the web app: F07. Typed messages whose amount has no digits keep today's reply.
- Opening voice notes to real customers: waits for Sunbird's retention answer (Q19, D7).

## Decisions

Answered by the user (s75):

- **D1 Language:** ask once with two buttons, then remember per contact, because Sunbird takes one language per clip and calls automatic detection unreliable (V100).
- **D2 Amount with no digits:** book nothing, say what was heard, ask the owner to type it. No number is guessed.
- **D12 Number words (s76, after step 1):** code reads amounts spoken in Luganda or English words (`parseAmountWords`, words in `ug/number-words.json`). One unknown or misplaced word means no amount, and the owner is asked to type it (D2). Voice rows still never auto-confirm (D5).
- **D3 Test inputs:** the user creates the Sunbird key and records about 10 invented notes with their correct text.

Defaults picked:

- **D4 Endpoint:** `POST /tasks/audio/transcriptions`, the current one. `/tasks/stt` and `/tasks/modal/stt` are deprecated (V100).
- **D5 Voice never auto-confirms:** a new extractor id `voice_llm@1.0.0` has base 5,000 (already approved in aip §7.2), so its best score is 6,500, below 8,000. Published Luganda word error rate is 16–30% (V101), and code can check an amount only against the transcript, not against the sound.
- **D6 No SMS patterns on transcripts:** voice goes straight to the model reader. `sms_regex` has base 8,500, so a spoken SMS wording could otherwise score as a real SMS.
- **D7 The key is the switch:** without `SUNBIRD_API_KEY`, voice notes wait as they do today. The key goes in `.env.local` and Vercel **Preview** only until Q19 is answered, because Sunbird stores uploaded audio and publishes no retention or training terms for it (V100).
- **D8 Spend cap:** each call writes one `ai_usage` row, so ADR-0013's caps cover it. The price isn't published, so `SUNBIRD_MICRO_USD_PER_MINUTE` is required with the key and has no default.
- **D9 Limits:** 2 minutes per note (our policy, not Sunbird's limit); 20 s timeout per call.
- **D10 STT lives in `packages/ai`,** because that package is the only caller of a model. It uses `fetch`; no new dependency.
- **D11 No stored transcript:** only the masked excerpt (≤ 200 characters) is kept, as for text. A retry transcribes again.

D1, D5, D7 and D10 outlive this feature, so they become **ADR-0021** (step 2). Approving this plan approves that ADR.

## Context

- Invariants touched: 1, 5, 7, 8, 10, 12, 15 (and 2 for the new key)
- ADRs: 0010, 0013, 0018, 0019, 0020
- Doc sections: aip §4.3, §7.2, §11; dom §6, §7; thr TB8, SEC-05, SEC-14, SEC-32, SEC-33, SEC-35
- Facts and open questions: V36, V80, V90, V93, V100, V101; Q4, Q19, Q36, Q47
- Area rules (load on their own): `ai.md`, `api.md`, `database.md`
- Skills and docs: Sunbird guide https://docs.sunbird.ai/guides/speech-to-text (read 2026-12-18); the `claude-api` skill before touching `packages/ai`
- Code read:
  - `apps/api/src/system/books/`: `route.ts`, `extract.ts`, `jobs.ts` (`extractJob`, `extractRead`, `giveUp`), `ingest.ts` (`routeUpload`, `prepareMedia`), `plan.ts` (`textDrafts`, `planBooks`, `Locator`), `summary.ts`, `wiring.ts`, `store.ts`
  - `apps/api/src/system/`: `files/sniff.ts`, `jobs/drain.ts`, `env.ts`; `apps/api/src/legal/privacy.ts`
  - `packages/ai/src/`: `extractors/text-llm.ts`, `extract-text.ts`, `caps.ts`, `cost.ts`, `categorise/confidence.ts`
  - Migrations: B20 media pipeline (`wa_source_finish`, `wa_summary_claim`), B18 `wa_contacts`, B21 review functions

## Design

- **Principle:** put the unreliable step behind an adapter, and let nothing it produces count until a person confirms it.

### Data

Migration `20261221100001_b22_voice_language.sql`, additive only:

- `private.wa_contacts.voice_language text null check (voice_language in ('lug','eng'))`. This is a WhatsApp system table (ADR-0018).
- `wa_source_links.waiting_for` also accepts `'voice_language'`.
- `wa_voice_language(p_wa_user)` returns the saved language, or null.
- `wa_voice_language_set(p_wa_user, p_language)`, in one transaction: saves the language, finds that contact's `voice_note` sources still `stored`, reopens their links (`waiting_for`, `finished_at`, `summary_claim`, `summarized_at` → null) and returns the source ids. It takes no business id; the businesses come from the links (SEC-26), and only links in the business the contact still uploads to are reopened (s77). A second call returns any source still `stored`, so a crash before queueing loses nothing.
- Same pattern as B20: definer functions owned by `kitabo_definer`, invoker wrappers, execute for `service_role` only.
- pgTAP `110_b22_voice_language.test.sql`: anon, authenticated (all 4 roles) denied; bad language refused; another contact's and another business's sources untouched; extracted sources untouched; second call safe; `{start_ms, end_ms}` locator accepted.

The locator shape, the `voice_note` kind, the bucket and the dedupe kind `voice` already exist.

### Contracts

None. No web endpoint changes.

### Code

- `packages/ai/src/speech/`:
  - `SpeechToText.transcribe({ bytes, mime, language, durationMs })` → `{ text, segments: {start_ms, end_ms, text}[] | null }`.
  - `SunbirdSpeechToText`: multipart `audio` (fixed name `note.ogg`), `language`, `timestamps=true`; Bearer key; response checked with Zod. `audio_url` is dropped, never logged or followed. Errors are typed as retryable (timeout, 408, 429, 5xx) or not (400, 401, 422).
  - `transcribeWithCaps`: `checkCaps` → call → one usage row (`purpose: speech_to_text`, `prompt_version: speech_to_text@1`, cost = seconds × rate, rounded up once, in integers). A failed call is charged its full length, so the cap over-counts rather than under-counts.
- `packages/ai/src/extractors/voice-llm.ts`: transcript → `textLlm` (prompt `voice_message@1`: `text_message@2` plus a section on transcripts, step 5a; typed messages keep `text_message@2`) → each candidate gets `voice_llm@1.0.0` and a time locator: the first to last segment its text overlaps, or the whole clip when there are no usable segments.
- `confidence/v1.json`: add `"voice_llm": 5000`. No existing row's score changes.

### Flow

1. `wa.ingest`: download and sniff as today [network call: Graph]. Audio must be OGG with an `OpusHead` header. Its length comes from the last OGG page. Over 2 minutes or another audio type → a reply, nothing stored. Otherwise stored and queued [queue: extract]. Skipped when no key is set (D7).
2. `books.extract`, route `voice`:
   1. No key → waits as today (`voice_model`).
   2. No saved language → send the buttons [network call: WhatsApp], then finish the link as `voice_language`, already summarised. The job ends and other uploads' replies aren't held up. The key is `vl:<wa_user_id>:<Kampala date>`, so a burst of notes asks once a day.
   3. Otherwise `stored → extracting`, read the bytes [network call: Storage], transcribe [network call: Sunbird], read the transcript [network call: Claude or Groq].
   4. Plan and write as for text [transaction], with dedupe kind `voice`, so a note can match a statement row it describes.
3. Language answer: a tap `vl:lug` / `vl:eng`, or the typed word while a note is waiting → `wa_voice_language_set` [transaction] → queue each returned source [queue: extract]. "voice luganda" / "voice english" changes it at any time. This runs after the password check and before the review check. Notes kept since B20 are read too, as promised to the owner.
4. Reply: the batched summary as today, then the B21 questions, which show the amount heard.

### Owner-facing copy (each under 600 characters)

- **Ask:** "Which language do you speak in your voice notes? I'll remember it. To change it later, type: voice luganda, or voice english." Buttons: Luganda · English
- **No digits (key `vn:<source_id>`):** "I heard: “…”. I couldn't get the amount. Please type it with numbers, like: paid sugar 45,000." Sent once per note. If other payments in the note were booked, it starts "I added the rest, but".
- **Not heard (summary line):** "I couldn't hear 1 voice note. Please type it instead."
- **Too long:** "That voice note is too long for me. Please keep it under 2 minutes."
- **Other audio:** "I can only listen to WhatsApp voice notes. Please record one here, or type it."
- **Language saved, nothing waiting (added s81, approved by the user; key `vls:<inbound_id>`):** "Got it. I'll listen for Luganda in your voice notes." (or English). When notes were waiting, the summary is the reply.

### Invariants

- **1:** tenant comes from the source row or the contact's links, never from the tap, transcript or model.
- **2:** `SUNBIRD_API_KEY` is read only in `apps/api/src/system/env.ts` and passed in.
- **5:** every row has the clip as source, a time locator, an excerpt and `voice_llm@1.0.0`.
- **7:** the best possible voice score is 6,500, so every row that only a voice note proves goes to review.
- **8:** fixed reply keys, compare-and-set status moves, and a language function that is safe to repeat.
- **10:** a transcript is untrusted text and is wrapped like any message. Spoken instructions can't reach a tool, because there are none.
- **12:** the transcript is phone-tokenised before the model and masked in the excerpt; text, bytes and `audio_url` are never logged. The audio itself can't be masked: names and numbers spoken aloud reach Sunbird. That is why D7 exists.
- **15:** caps are checked before Sunbird and again before the model. Over the cap, the job waits until 00:00 Kampala.

### Failure modes

| Failure | What happens | Cleaned up by |
|---|---|---|
| Sunbird down, slow or 429 | job retries with backoff, 3 reads in all | `giveUp` → `failed`, then the "couldn't hear" line (TB8) |
| Sunbird 401 or 422 | source fails at once, error logged without the body | admin sees `job_failures`; the owner is asked to type it |
| Empty transcript | source `failed` (`no_speech`) | "couldn't hear" line |
| Process dies after Sunbird, before the write | the retry transcribes again: paid twice, booked once | compare-and-set and `books_write_batch` |
| Process dies after the language is saved, before queueing | the `wa.ingest` retry returns the same sources | `wa_voice_language_set` |
| The owner never answers the language question | the note stays stored; a later note on another day asks again | — |
| Five notes in one batch outlast the 120 s job lease | they could be processed twice | step 7: the drain reads `extract` one job at a time |

### Trade-offs

Chosen: transcribe, then reuse the text reader. Strongest rejected option: one model that takes audio and returns the fields. It would be one call, but neither provider adapter takes audio today, and it would leave no transcript for code to check amounts against.

## Cost

- **Sunbird:** price not published (Q47). Step 1 reads it from the account's rates endpoint. No Sunbird figure is given until then.
- **Model:** one text call per note, about USD 0.0003 (aip §9: USD 0.015 for 50), plus categorising when no rule applies.
- **WhatsApp:** replies inside the 24-hour window; one extra message per contact for the language.
- **This plan's checks, cap:** 40 Sunbird calls, 40 model calls (≤ USD 0.05) and 25 WhatsApp sends. If step 1 shows the Sunbird calls would cost more than USD 1, stop and ask.

## Steps

More than 6 steps, so build in a fresh session. Steps 1 and 11 need the user.

- [x] 1. Probe Sunbird: `packages/ai/scripts/stt-probe.ts` sends the notes in `evals/samples/voice/` (git-ignored) and prints counts only: OGG/Opus accepted, seconds per call, segments present, digits or words, amounts right. Also read the account's rates and limits. Record V102 and update Q4, Q36, Q47. (check: all notes return 200 and a transcript; **stop and ask** if OGG is refused, or if fewer than half of the amounts come back as digits)
- [x] 1a. Number-word reader (D12): `packages/domain/src/parse-amount-words.ts`, the country-pack word list, and tests. (check: the confirmed phrases parse; unclear wording is refused; a break fails)
- [x] 2. ADR-0021 (include D12) and its index line; aip §3, §4.3, §11 and TB8 updated. (check: links resolve)
- [x] 3. Migration and pgTAP 110. (check: `pnpm db:test` PASS)
- [x] 4. `SpeechToText`, `SunbirdSpeechToText`, `transcribeWithCaps`, with a fake server. (check: tests for success, timeout, 401, 422, 429, 5xx, bad JSON, cap reached → 0 calls, cost rounding)
- [x] 5. `voice-llm.ts` and the confidence entry; when an amount has no digits, use `parseAmountWords` through an option that only voice passes, so `text_llm` is unchanged. (check: tests for locators, no segments, a spoken SMS wording, a phone spoken in groups of digits, a spoken injection; best score 6,500)
- [x] 5a. Voice-only prompt (approved by the user, s79): `voice_message@1` = `text_message@2` plus a section on transcripts and number words; typed messages keep `text_message@2`. **Built; live check partly run (V105):** 4 of 5 Luganda notes and 1 of 7 injection texts pass. Left: `lug-05`, the 5 English notes, 5 notes with no money, 6 injection texts = 17 calls. **Passed (s80, V106):** all 17 run; the one wrong amount is `eng-08`, Sunbird's own 850. (check: the 10 saved transcripts, 0 wrong amounts added; "not money" notes stay `other`; injection evals. `eng-08` holds Sunbird's own 850 for 8,500 (V102), which no prompt can fix: expect it to be reported, and judge it apart)
- [x] 6. `sniff.ts`: OpusHead and length. (check: tests for 119 s, 121 s, a truncated file, and Vorbis in OGG)
- [x] 7. Env (`SUNBIRD_API_KEY`, `SUNBIRD_MICRO_USD_PER_MINUTE`, both or neither), `.env.example`, wiring, and one-at-a-time reads for `extract`. (check: env and drain tests)
- [x] 8. `books.extract` voice path, no-digits message, summary lines. (check: unit tests; `planBooks` reports which rows had no amount. **From s78:** store `time_locator`, and take the excerpt from `locator`; mask spoken phones in the excerpt with `spoken_pattern`; a voice note the model calls `other` is asked to be typed, not given the bookkeeping-only decline; the question must show in or out, because the model's direction flips when the verb was lost; `SpeechToTextError.retryable` decides back-off or `failed`)
- [x] 9. Language question and answer in `routeUpload`. (check: `pnpm test:api-db`: ask once for 3 notes → tap → 3 sources read → 1 summary; a repeated tap adds nothing; another contact's notes untouched. **Race (s77):** if the owner answers between the job's language check and its `finish("voice_language", summarised)`, the link closes after it was reopened and the note is booked with no reply; so the job re-reads the language after finishing, and reopens if one is now saved)
- [x] 10. Privacy notice names Sunbird and what it gets; `DEFAULT_CONSENT_VERSION` → `2026-12-draft-2`. Then full checks and the breaks below. (check, s82: lint + typecheck 0; `pnpm test` 108 / 1,682; `pnpm db:test` 34 / 1,126 PASS; `pnpm test:api-db` 12 / 64; api build 0; docker `/health` 200, `/legal/privacy` shows `2026-12-draft-2` + Sunbird; breaks (a) 3, (b) 3, (c) 5 FAIL → PASS. `pnpm evals` **not run**: it is live only and would spend model calls)
- [x] 11. Live, after the user says yes: push the migration to Frankfurt, set the Preview env, send 3 notes from the test phone (Luganda, English, one with the amount in words). (check: rows in `needs_review` with time locators, correct replies, 0 new job failures — s82: 3 voice rows `needs_review` with locators, every reply `read` or `delivered`, `job_failures` 3 → 3; accuracy findings in Progress)
- [x] 11a. (added s82, approved by the user) Pin a voice note's language on its first read: `wa_source_links.voice_language`, `wa_voice_language_pin` (first value wins), the job uses the pinned one; reopening a never-read note clears its pin. Then re-run step 11's Luganda note live. (check: pgTAP 111, unit + api-db tests, 2 breaks FAIL → PASS; live Luganda note sent as `lug` — s82: pinned `lug`, first call timed out, retry transcribed Luganda text, booked)
- [x] 12. Close-out: Result, facts, SEC-32 and SEC-35, context map, registry. (check: line budgets — s83: V107, Q48, Q49; SEC-32 and SEC-35 rows; context map; `wc -l` within budget)

## Files

- Create: `packages/ai/src/speech/{speech-to-text,sunbird,transcribe}.ts`, `packages/ai/src/extractors/voice-llm.ts`, `packages/ai/scripts/stt-probe.ts`, `apps/api/src/system/books/voice-language.ts`, the migration, pgTAP 110, `docs/adr/0021-speech-to-text-sunbird.md`, and tests beside each
- Change: `confidence/v1.json`; `books/{extract,jobs,ingest,plan,summary,store,wiring}.ts`; `files/sniff.ts`; `jobs/drain.ts`; `system/env.ts`; `env.ts`; `legal/privacy.ts`; `.env.example`; the docs named above

## Acceptance criteria

- WHEN a contact with no saved language sends voice notes, KITABO SHALL ask for the language once that day and keep the notes.
- WHEN the contact answers, KITABO SHALL read every voice note it kept for them.
- WHEN a note states a payment with digits in the transcript, KITABO SHALL book it as `needs_review` with a `{start_ms, end_ms}` locator.
- WHEN an amount is spoken in number words that fit the rules, KITABO SHALL book it as `needs_review`, like digits.
- WHEN an amount has neither digits nor readable number words, KITABO SHALL book nothing for it and ask the owner to type it.
- WHEN Sunbird fails three times, KITABO SHALL tell the owner it couldn't hear the note.
- WHEN the spend cap is reached, KITABO SHALL make no Sunbird call and read the note after 00:00 Kampala.
- WHILE no Sunbird key is set, KITABO SHALL behave as it does today.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0; `pnpm db:test` → PASS; `pnpm test:api-db` → all pass.
- `pnpm --filter @kitabo/api build` → builds; docker `/health` → 200.
- `pnpm evals` → injection 0 confirmed. Accuracy stays report-only until a paid model key (Q33).
- **Breaks, each FAIL → restore → PASS:**
  - (a) remove the cap check before Sunbird → the "0 calls over the cap" test fails (invariant 15);
  - (b) give `voice_llm` base 8,500 → the "voice never confirms" test fails (invariant 7);
  - (c) drop the contact filter in `wa_voice_language_set` → pgTAP fails (invariant 1).

## Risks and open questions

- **Q4:** real accuracy on shop talk and amounts is unknown until step 1. Digits or words isn't documented.
- **Q19:** Sunbird's retention and training use of API audio isn't published. Ask them in writing before real customers.
- **Q47:** price and rate limits aren't published.
- A wrong amount that sounds plausible reaches the review question. The owner's check is the only guard, so the question must keep showing the amount.
- Digits can be wrong too: Sunbird wrote a spoken 8,500 as 850 (V102). "asatu" (300,000) and "esatu" (30,000) differ by one vowel. Both reach the owner's check only.
- Opening words were lost in some notes (V102), which can hide whether money came in or went out. Step 5 must test a note with no verb.
- The 2-minute limit is a guess at what owners need. Revisit it with pilot data.

## Progress

- 2026-12-18 · session 75 · plan written; Sunbird docs read (V100, V101). No code.
- 2026-12-18 · session 76 · approved by the user ("Build B22"). Step 1 started, **not passed**: `stt-probe.ts` written and run against a stub only, 0 Sunbird calls. Blocked: `SUNBIRD_API_KEY` in `.env.local` has no value and `evals/samples/voice/` has no notes. File naming is in the script header. The default run reads the price card; `--send` uploads.
- 2026-12-18 · session 76 · probe run on 10 notes sent from the user's phone (V102): all transcribed, but only 4 of 12 amounts came back correct in digits, so step 1's **stop and ask** applies. 10 Sunbird calls, USD 0.013. The user chose to read number words (D12) and confirmed five Luganda readings. Step 1a built and tested, break → FAIL → PASS. The user then corrected three phrases (joined "nagumu", "neebiri"), now tests. Words not yet shown to the user still need a native check (Q36).
- 2026-12-18 · session 77 · steps 2 and 3 done. [ADR-0021](../docs/adr/0021-speech-to-text-sunbird.md) written and indexed; aip §3, §4.3, §7.2, §9.2, §11, §13 and TB8 updated. Migration `20261221100001_b22_voice_language.sql` applied **locally only**; `pnpm db:test` PASS 34 files / 1,126 tests (32 new). Break (c) run early: contact filter dropped → tests 19, 23, 25, 27, 29 FAIL; business filter dropped → 6 FAIL; restored → PASS. The `{start_ms, end_ms}` locator was already tested in `026`. Added beyond the plan: the business filter, so a contact who left a business or withdrew consent gets no note read.
- 2026-12-18 · session 78 · steps 4 and 5 done. Tests: `speech.test.ts` (40, against a local HTTP server) and `voice-llm.test.ts` (37). Breaks (a), (b), partial amounts allowed, narrow phone pattern → 2, 3, 6, 5 FAIL → PASS. Stricter than planned, voice only: no amount when the model's excerpt isn't in the transcript, starts with 0, or is part of a longer spoken amount; a wider phone pattern (`spoken_pattern`) for numbers read out in groups; transcripts up to 4,000 characters. A bad 200 response is retried. **Live check on the 10 saved transcripts (V104): Luganda 0 of 6 amounts, because the model says "other"** → step 5a. 34 of the plan's 40 model calls used.
- 2026-12-18 · session 79 · steps 6 and 7 done; 5a built, its live check partly run. 5a: `voice_message@1` and its own schema (amounts up to 150 characters, because a long spoken amount over the typed 40 would lose the whole note). Live: V105; `packages/ai/test/live/voice-message.live.ts` runs the rest, with a call limit and a case filter. **40 of 40 model calls used**, so the rest of 5a and step 11 need a new cap from the user. Step 6: `checkVoiceNote` reads the length from the pages and again from the packets and takes the longer, so a forged header can't dodge the limit or the price; the 10 real notes match to the millisecond (53.52 s in all). **Step 8 must call it** (nothing does yet), before storing and again before Sunbird, and give its `durationMs` to the cost. Step 7: half a Sunbird setup logs `voice_notes_disabled` and voice waits. `pnpm test` 106 / 1,650; 4 breaks (7, 1, 2, 1) FAIL → PASS.

- 2026-12-22 · session 80 · new model-call cap 80 from the user. 5a live check finished (V106): 17 calls, 57 of 80 used. Step 8 built: the job asks for the language (buttons `vl:lug` / `vl:eng`, key `vl:<wa_user_id>:<day>`) and finishes the link as `voice_language`, summarised; otherwise stored → extracting, the length checked again, Sunbird, `voice_llm`, plan and write. Voice rows store the time locator; excerpts mask spoken phones (`safeSpoken`); `planBooks` returns `unpriced`. A note heard with no amount → `failed` `voice_no_amount`, link summarised, and the `vn:<source_id>` message is its only reply; other rows of the same note are booked. A note the model calls `other`, an empty transcript or a Sunbird 400/401/422 → `failed` → "I couldn't hear"; 408/429/5xx back off, then `giveUp`. Ingest checks Opus and 2 minutes on arrival, only when Sunbird is set (D7). The summary shows one voice line: "couldn't hear" replaces "coming soon", which only shows without the key, so every reply stays under 600. Copy lives in `books/voice.ts`; step 9 adds the answer path. The review question already shows in or out ("you paid" / "you received"). `pnpm test` 108 / 1,676, `pnpm test:api-db` 11 / 61, `pnpm db:test` 34 / 1,126, lint + typecheck 0, api build 0; 5 breaks FAIL → PASS.
- 2026-12-22 · session 81 · step 9 done. `routeUpload` reads the language after the password check, before the review check, only when Sunbird is set: a tap `vl:lug`/`vl:eng`, "voice luganda"/"voice english" at any time, or the bare word only while no language is saved (after that it is a book line). It calls `wa_voice_language_set` (new `BooksStore.voiceLanguageSet`) and queues each returned note; the summary is the reply. With nothing reopened and a change, it sends the new "Got it…" line (approved by the user, s81). Race: the job re-reads the language after `finish("voice_language")` and, if one is saved, reopens and queues. Tests: `books-voice.test.ts` (api-db, 3), parser tests in `voice.test.ts`, race tests in `voice-job.test.ts`. lint + typecheck 0, `pnpm test` 108 / 1,681, `pnpm test:api-db` 12 / 64, api build 0; breaks (race re-read off → api-db + unit FAIL; bare-word guard off → api-db FAIL) → PASS. `pnpm db:test` not rerun (no SQL change). 0 model calls (57 of 80 used).
- 2026-12-22 · session 82 · step 10 done. `legal/privacy.ts`: keeps the voice language and the recording with a masked extract, not the transcript; §3 names Sunbird AI, says it gets the recording and the language, that spoken names and numbers reach it, that it keeps recordings with no published retention or training terms, and that real customers' notes won't go to it until it confirms them in writing (D7, Q19). A new legal test checks every processor is named. `DEFAULT_CONSENT_VERSION` → `2026-12-draft-2` (env, `.env.example`, 2 tests). Existing consent rows keep `2026-12-draft`; nothing re-asks (that is L4's job). Checks and breaks in step 10. 0 model calls (57 of 80 used).
- 2026-12-22 · session 82 · step 11 set up (user's yes): Frankfurt `db push` dry run = exactly `20261221100001`, applied, local = remote 27; advisors security INFO ×10 + Auth WARN, performance INFO only. Sunbird variables already on Vercel but targeting Preview **and Production**; the user chose Preview only (changed via connector, values untouched, D7). Preview `dpl_2H9p7gk6ESCntMk9cGiSpo39sw6Y` (version `b22-s82`, fra1) from the repo root; Meta's alias `kitabo-api-git-b18-whatsapp-webhook` moved to it; `/health` 200, no bypass 302, unsigned POST 401, `/legal/privacy` `2026-12-draft-2`. Vault `kitabo_drain_url` placeholder → alias + bypass (psql `\getenv`, length 148), first tick 202. The 10 s76 probe notes were still `stored` and would have been reopened by the language answer; the user chose to close them: one guarded block, `stored → extracting → failed`, `error = superseded_test_probe`, 10 rows, 0 proofs. Baseline at 05:30 UTC: `job_failures` 3, `ai_usage` 31 rows, 0 contacts with a voice language.
- 2026-12-22 · session 82 · step 11 live run, **not yet passed**. 4 notes from the test phone, 05:35–05:39 UTC. (1) Luganda: question `vl:` read, tap at 05:35:28, Sunbird timed out at 20 s (D9; V102 saw 1.6–3.1 s); the user typed `voice english` at 05:35:57 ("Got it" `vls:` read); the retry at 05:36:23 read the saved language again (`jobs.ts:156`), so **the Luganda clip was sent as `eng`** → `voice_no_amount` → `vn:` read. (2) English: `needs_review` out 45,000 `stock_purchase`, 6,000 bp, locator 850–5,470 ms, `voice_llm@1.0.0` / `voice_message@1`. (3) English: `needs_review` in **480,000** `sale`, locator 500–5,770 ms, excerpt "…480,000 shillings" (amount the user meant still to be confirmed). (4) a 4th note → `voice_not_money` → "couldn't hear". Summary `sum:` read; 11 review questions answered, none on the voice rows yet. 28 sends, all `read`; `job_failures` 3 → 3. Spend: Sunbird 5 calls (1 timeout charged in full), USD 0.0061; Groq 6 calls, USD 0.0026; **63 of 80 model calls used**.
- 2026-12-22 · session 82 · step 11a built. Migration `20261222100001_b22_voice_language_pin.sql` (column, `wa_voice_language_pin`, `wa_voice_language_set` replaced as `kitabo_definer` via `set role`, since only the owner may replace it). `BooksStore.voiceLanguagePin`; `jobs.ts` uses the pinned language. Tests: pgTAP `111` (25), a unit test (408 → language changed → retry still `lug`), an api-db test. `pnpm db:test` 35 / 1,151 PASS; `pnpm test` 108 / 1,683; `pnpm test:api-db` 12 / 65; lint + typecheck 0; api build 0. Breaks: job ignores the pin → unit 1 + api-db 1 FAIL; SQL loses first-wins → pgTAP 18, 25 FAIL → PASS. Local only so far.
- 2026-12-22 · session 82 · step 11a live: Frankfurt dry run = exactly `20261222100001`, applied, local = remote 28; advisors unchanged (security INFO ×10 + Auth WARN); both private functions owned by `kitabo_definer`, empty search_path. Preview `dpl_8bm7gCaN22XXuQLXTUyxoNE48cAt` (`b22-s82-pin`, fra1), Meta's alias moved; `/health` 200, no bypass 302, unsigned POST 401. Waiting for the Luganda re-run.
- 2026-12-22 · session 82 · step 11a re-run live: `voice luganda` → `vls:` read; Luganda note 06:05:16, pinned `lug`; Sunbird timed out at 20 s again (2 of 2 first Luganda calls; English calls 2.0–3.4 s), retry 06:06:13 ok in 3.4 s, transcript in Luganda → `needs_review` **in** 5,000 `sale`, 5,000 bp, excerpt "Nguze ssukaali ku nkumi ttaano." (amount right; **direction wrong**: *nguze* = I bought), locator 1,230–1,430 ms (200 ms, suspiciously short); summary `delivered`; `job_failures` 3. Spend this re-run: Sunbird 2 calls USD 0.0028, Groq 2 calls USD 0.0008; **65 of 80 model calls used**. Session total: Sunbird 7 calls USD 0.0089, Groq 8 calls USD 0.0034. Open for close-out: Luganda first-call timeouts (20 s limit, D9), direction on *nguze*, the short locator, the 480,000 note (what the user said is still to be confirmed).
- 2026-12-22 · session 83 · step 12 close-out. The user's account of the notes: note 3 was **48,000** (Sunbird wrote 480,000), the rest as Kitabo heard them → V107. Decisions (user): keep the 20 s timeout and record the Luganda first-call timeouts (Q48); fix *nguze* in a later `voice_message@2` once the eval gate can run (Q49); record the short locator only (V107). SEC-32 and SEC-35 rows, context map, registry updated. 0 model calls (65 of 80 used).

## Result

Done. A WhatsApp voice note in Luganda or English becomes a `needs_review` row with the clip as its proof and a `{start_ms, end_ms}` locator. Kitabo asks for the language once, remembers it, and pins it on a note's first read (11a). Number words are read for voice only (D12). Caps hold before every Sunbird call; no key → behaviour as before. Live on Preview + Frankfurt (28 migrations): 5 notes, all `needs_review`, every reply `read` or `delivered`, 0 new job failures. Accuracy is weak: a tenfold digit error (48,000 → 480,000), a wrong direction on Luganda *nguze*, and first Luganda calls that time out (V107, Q48, Q49). The owner's "Yes" is the guard. Sunbird stays off Production until Q19 is answered (D7). `pnpm evals` not run (live only, Q33).

## What we learned

- Speech-to-text digits are not trustworthy: 850 for 8,500 (V102) and 480,000 for 48,000 (V107). Voice must never confirm on its own (invariant 7 held).
- Luganda's first call is slow (20 s timeouts, 2 of 2) while retries are fast; a billed timeout is the cost of keeping the 20 s limit.
- A retry must use the inputs of the first try: changing the language between tries sent a Luganda clip as English (fixed by the pin, 11a).
- Direction comes from Luganda verbs the prompt doesn't know yet (*nguze*); that needs eval cases, so it waits for a paid key.
- Old test data can be reopened by new features: the s76 probe notes had to be closed before the live run.

## Next session

"Plan B23 (Auth: OTP via the SMS hook → WhatsApp; admin TOTP) on a new branch `b23-auth-otp` from `main`. First check B22 is committed and merged (PR from `b22-voice-notes`), and whether Vault `kitabo_drain_url` was restored to the placeholder."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

plan approved (s76); step 1 run (V102): 10/10 transcribed, 4/12 amounts right in digits; step 1a number-word reader, native corrections added, break FAIL → PASS (s76); steps 2–3 (s77): ADR-0021, `pnpm db:test` 34 / 1,126 PASS (local), 2 breaks FAIL → PASS, `pnpm test` 104 / 1,541; steps 4–5 (s78): lint + typecheck 0, `pnpm test` 106 / 1,618, api build 0, 4 breaks FAIL → PASS; live Groq Luganda 0/6 amounts (V104); steps 6–7 (s79): `pnpm test` 106 / 1,650, 4 breaks FAIL → PASS, api build 0; 5a live, partly run: Luganda 3/5 amounts, 0 wrong (V105); s80: 5a done (V106, 17 calls); step 8: lint + typecheck 0, `pnpm test` 108 / 1,676, `pnpm test:api-db` 11 / 61, `pnpm db:test` 34 / 1,126, api build 0, 5 breaks FAIL → PASS; step 9 (s81): `pnpm test` 108 / 1,681, `pnpm test:api-db` 12 / 64, api build 0, 2 breaks FAIL → PASS; step 10 (s82): `pnpm test` 108 / 1,682, `pnpm db:test` 34 / 1,126, `pnpm test:api-db` 12 / 64, docker `/health` 200, breaks (a) 3, (b) 3, (c) 5 FAIL → PASS; evals not run; step 11 live (s82): Frankfurt 28, 3 voice rows `needs_review` with locators, replies `read`, job failures 3 → 3; step 11a pin: `pnpm db:test` 35 / 1,151, `pnpm test` 108 / 1,683, `test:api-db` 12 / 65, 2 breaks FAIL → PASS, live Luganda re-run pinned `lug`; step 12 (s83): V107, Q48, Q49, SEC-32/35, line budgets in limit; not committed
