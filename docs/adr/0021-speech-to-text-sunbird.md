# ADR-0021: Voice notes through Sunbird: one saved language, number words read by code, never auto-confirmed

- **Status:** accepted 2026-12-18 (approved with the [B22 plan](../../plans/B22-voice-notes.md); number words added by the user in session 76)
- **Date:** 2026-12-18
- **Feature(s):** B22 (later F07 plays the clip, L4 covers the privacy policy)
- **Deciders:** user + Claude sessions 75 (plan), 76 (probe, number words), 77 (recorded)

## Context
- Owners want to speak a payment in Luganda or English instead of typing it. Neither model provider's adapter takes audio today.
- Sunbird takes **one language per clip** and calls its own language detection unreliable (V100).
- Published Luganda word error rate is 16–30% (V101). On 10 real WhatsApp notes (V102), every clip was transcribed, but all 6 Luganda amounts came back as **words**, and 1 English amount came back **wrong in digits** (8,500 as 850). Opening words were lost in 3 notes.
- Code can check an amount against the transcript, but not against the sound. A wrong transcript therefore passes every code check we have ([ADR-0010](0010-confidence-from-code-checked-signals.md)).
- Sunbird stores uploaded audio and publishes no retention or training terms for it (V100, Q19). Audio can't be masked, so names and numbers spoken aloud reach Sunbird.
- The price is USD 0.015 per minute, billed per second (V102). It isn't published (Q47).

## Decision
Transcribe with Sunbird behind a `SpeechToText` adapter, read the transcript with the existing text reader, and let nothing a voice note says count until the owner confirms it.

1. **The adapter lives in `packages/ai`,** the only package that calls a model. It uses `fetch`, with no new dependency. The spend caps are checked before each call and each call writes one `ai_usage` row ([ADR-0013](0013-ai-spend-caps-defer-not-drop.md)).
2. **The language is asked once and remembered per contact,** in `private.wa_contacts.voice_language` (`lug` or `eng`, the [ADR-0018](0018-whatsapp-identity-bsuid.md) table class). The note waits until the owner answers. "voice luganda" or "voice english" changes it at any time.
3. **Voice never auto-confirms.** A separate extractor id, `voice_llm@1.0.0`, has base 5,000 bp. Its best score is 6,500, below the 8,000 threshold, so every row that only a voice note proves goes to `needs_review`. Transcripts never go through the SMS patterns, whose base is 8,500.
4. **Code reads number words, never the model.** `parseAmountWords` reads amounts spoken in Luganda or English, using the country pack's `ug/number-words.json`. One unknown or misplaced word means no amount: nothing is booked and the owner is asked to type it. Only voice uses it; typed messages are unchanged.
5. **The key is the switch.** Without `SUNBIRD_API_KEY`, voice notes wait as they did before B22. Until Q19 is answered in writing, the key is set only in `.env.local` and Vercel **Preview**, never Production.
6. **No transcript is stored.** Only the masked excerpt (at most 200 characters) is kept, as for text.

## Options considered
| Option | For | Against |
|---|---|---|
| A (chosen): transcribe, then reuse the text reader | code can check the amount against a transcript; reuses the tested prompt, dedupe and review loop | two outside calls; speech errors reach the review question |
| B: one model that takes audio and returns the fields | one call | no adapter takes audio today; no transcript for code to check against |
| C: let the model turn number words into a number | handles odd wording | the amount would rest on the model alone, against ADR-0010 |
| D: digits only, ask the owner to type every other amount | simplest and safest | would have refused all 6 Luganda amounts in the probe |
| E: detect the language, or try both | no question to answer | detection is unreliable (V100); trying both doubles the cost and needs a rule to pick a winner |

## Consequences
- Good: an owner can record a payment by voice in either language; the clip stays as proof; a misheard amount can't enter the books unseen; another speech provider is a new adapter only.
- Bad / accepted risks:
  - Every voice payment costs the owner a tap.
  - A plausible wrong amount is caught only by the owner, so the review question must always show it. In Luganda, "asatu" (300,000) and "esatu" (30,000) differ by one vowel.
  - A note that mixes both languages is sent as the saved one.
  - The number-word list is only partly checked by a native speaker (Q36).
  - Voice stays closed to real customers until Q19 is answered.
- What would make us revisit this: Sunbird's answer on retention; reliable language detection; pilot data showing that voice amounts are right often enough to raise the base, which takes a new `confidence/vN.json` and an eval run; a provider adapter that takes audio and returns a transcript too.

## Verification
- Tests (B22 steps 4–9): the best `voice_llm` score is 6,500 and stays `needs_review`; over the cap → 0 Sunbird calls; a spoken SMS wording doesn't reach the SMS patterns; unclear number words → no amount; ask once for 3 notes → one tap → 3 read.
- pgTAP `110_b22_voice_language`: API roles can't reach the language functions; one contact's answer never touches another contact's or another business's notes.
- Breaks: cap check removed, `voice_llm` base raised to 8,500, contact filter dropped → each fails its test.
- Live (step 11): 3 notes from the test phone land in `needs_review` with time locators.
