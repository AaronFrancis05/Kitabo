# Context map: what to read for each feature

> Read one row, never the whole file: `grep -n "^| B07 " docs/context-map.md`. A row lists the smallest set of sections a session needs for that feature. Read each section by heading (`grep -n "^#" <file>`, then Read with `offset`/`limit`). Facts and questions: `grep -n "B07" docs/facts.md`. The invariants (#) are the ones in CLAUDE.md. A plan's Context section starts from its row; close-out corrects the row if the plan needed something else.
>
> Abbreviations: **dom** = [architecture/domain.md](architecture/domain.md), **flo** = [architecture/flows.md](architecture/flows.md), **aip** = [architecture/ai-pipeline.md](architecture/ai-pipeline.md), **thr** = [security/threat-model.md](security/threat-model.md) (TB = trust boundary in §4; SEC = control in §5), **BP** = [BUILD_PLAN.md](BUILD_PLAN.md), **ADR-n** = [adr/](adr/README.md). Rules = `.claude/rules/`.

## Stage A: design the logic
| ID | Read | Invariants |
|---|---|---|
| A1–A7 | Done: Gate A passed 2026-12-14. To change an accepted decision, write a new ADR that supersedes it ([ADR index](adr/README.md)) | all |
| A7 | ADR-0014; CLAUDE.md; this file; plans/TEMPLATE.md | — |

## Stage D: Figma design (rules: design.md, read by hand)
| ID | Read | Invariants |
|---|---|---|
| D1 | done (s87): [plan](../plans/D1-research-moodboard.md) Result; FigJam page [`00 Research`](https://www.figma.com/board/7bbxr5Yb5pv5OzlnRWIW6n?node-id=25-1808); `design/research/manifest.json`; V139 | — |
| D2 | done (s89), re-decided (s91): ADR-0024 (direction A; ADR-0029's C superseded); FigJam page [`01 Directions`](https://www.figma.com/board/7bbxr5Yb5pv5OzlnRWIW6n?node-id=39-1808). Was: BP §6 Stage D, incl. "What makes Kitabo stand out"; impeccable `init` → PRODUCT.md; D1 plan Result (all 31 kept; where they agree and where they pull apart); design.md | 14 |
| D3 | [ADR-0024](adr/0024-visual-direction-counter-book.md); PRODUCT.md; tile A (FigJam 39-1808); `.taste-skill/quiet-instrument/direction.json` (palette, type); BP §6 D3; design.md; `figma-use` + `figma-generate-library` skills | 3 |
| D4 | [plans/D4-icon-system.md](../plans/D4-icon-system.md); BP §6 D4 (icon spec) | — |
| D5 | DESIGN.md; BP §6 D5; dom §6 (proof viewer); aip §7 (confidence badge); ADR-0025 | 5, 7 |
| D6 | done (s112): [plan](../plans/D6-screens.md) Result, incl. "For the code"; DESIGN.md Shell; Figma pages `07 Shell`, `10 Core` (with the [shop menu](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=180-9133)) to `16 Landing`; data and checks in `design/d6/` | 3, 5, 6, 7, 9, 12, 14 |
| D7 | D6 plan Result; `06 WhatsApp` parts; ADR-0025 (prototype the number → proof move too); BP §6 D7; flo §2, §3, §8; dom §14; plan Result; page [`17 Prototypes`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-42) | 12 |
| D-review | [plan](../plans/D-review.md); D6 plan Result, "For D-review"; DESIGN.md; ADR-0025; rules design.md (quality bar); impeccable critique; design:accessibility-review | — |

## Stage B: backend
| ID | Read | Invariants |
|---|---|---|
| B01 | ADR-0001, ADR-0002, ADR-0007; BP §2; flo §1; thr TB12; SEC-24, SEC-43, SEC-44, SEC-45, SEC-47 | 2 |
| B02 | ADR-0007 (region, Q24 first); BP §6 B02 | — |
| B03 | ADR-0004; dom §1, §2, §15, §16; thr TB5; SEC-13, SEC-18, SEC-20, SEC-25, SEC-27, SEC-29; rules database.md | 1, 13 |
| B04 | ADR-0004, ADR-0008; dom §3–9, §15, §16; flo §9, §10; thr TB5, TB6; SEC-13, SEC-25, SEC-30; rules database.md; `supabase/tests/helpers/tenants.psql` (B03) | 1, 3, 5, 6, 8, 9 |
| B05 | ADR-0008; dom §1, §4 (worked examples), §12, §16; rules domain.md | 3, 4, 14 |
| B06 | ADR-0002, ADR-0004, ADR-0008, ADR-0015; flo §1; thr TB2; SEC-04, SEC-11, SEC-12, SEC-13, SEC-14, SEC-16, SEC-17, SEC-24, SEC-46; V53, V60–V63; rules api.md, database.md | 1, 2, 3, 11, 12 |
| B07 | ADR-0003, ADR-0013; flo §7, §11; aip §9.3; thr TB9; SEC-36; V66; rules database.md, api.md | 8, 9, 11, 15 |
| B08 | ADR-0009, ADR-0012, ADR-0013, ADR-0016; aip §1, §5, §9, §11; thr TB7; SEC-05, SEC-33; facts V67–V70; skill claude-api; rules ai.md | 10, 12, 15 |
| B09 | aip §2, §3, §8; dom §7, §8; SEC-34 | 3, 7, 8 |
| B10 | as B09, plus aip §4.2 | 3, 7, 8 |
| B11 | aip §3 (As built B11, B12), §4.2, §8; domain.md §8; SEC-34; V73, Q10, Q21; rules ai.md; `evals/samples/README.md` (Airtel rules, local only); code `packages/ai/src/extractors/airtel-pdf.ts`, `packages/ai/src/pdf/`, `packages/domain/src/reconcile.ts`; plan `plans/B11-airtel-pdf-parser.md` (CSV part still to do) | 3, 4, 5, 7, 8 |
| B12 | ADR-0012; aip §2, §3, §4.2, §8; domain.md §8; SEC-33, SEC-34, SEC-35; V72, Q34; rules ai.md; code `packages/ai/src/extractors/`, `packages/domain/src/reconcile.ts` | 3, 5, 7, 10, 12 |
| B13 | ADR-0008 §6, ADR-0010, ADR-0012; aip §3 (As built B13, B13 SMS-patterns, B13 money-in), §4.3, §7.3; SEC-33, SEC-35; Q34, Q35, Q36, Q37, Q39, V74, V75, V76; rules ai.md; code `packages/ai/src/extractors/{extract-text,text-llm,sms-regex,locate,text-types,text-message-schema}.ts`, `packages/ai/prompts/text_message/v2.md`, `packages/domain/src/parse-amount.ts` (`parseTypedAmount`, `splitCurrency`), `packages/country-packs/{currencies.json,ug/sms-patterns.json}`; local test `packages/ai/test/sms-samples.local.test.ts`; plans `plans/B13-text-sms-extractors.md`, `plans/B13-sms-patterns.md` | 3, 4, 5, 7, 10, 12, 14, 15 |
| B14 | ADR-0011, ADR-0012; aip §3, §4.1; dom §6; SEC-32, SEC-33 | 5, 10 |
| B15 | ADR-0010, ADR-0012; aip §6, §7; dom §4, §5, §9; flo §9; SEC-34 | 7, 9 |
| B16 | ADR-0017 (key: account + ID + direction + `ref_leg`), ADR-0001, ADR-0010; dom §4, §6, §7 (as built B16), §16.2, §16.5, §16.6; flo §9; aip §2, §7.3; V76, Q37; code `packages/domain/src/dedupe.ts`, migrations `20261216100001`–`02` | 1, 5, 6, 7, 8 |
| B17 | ADR-0010, ADR-0016; aip §9.2, §10 (as built B17); BP §5 (eval thresholds); SEC-33, SEC-35; V77, Q33; rules ai.md; code `packages/ai/evals/{schemas,load,score,gate,run,report,private,cli}.ts`, `evals/README.md`, `.github/workflows/evals.yml` | 7, 10, 12 |
| B18 | flo §2; dom §14; ADR-0018; thr TB1; SEC-01, SEC-02, SEC-06, SEC-26; rules api.md | 8, 11, 12 |
| B19 | flo §8 (chat setup retired by ADR-0023); ADR-0018; `system/whatsapp/`; SEC-03, SEC-26, SEC-48 | 12 |
| B20 | ADR-0013; flo §2, §10; aip §2, §11; SEC-08, SEC-26, SEC-30, SEC-32 | 5, 8, 12 |
| B21 | ADR-0019; flo §3, §9; dom §5, §9; SEC-07, SEC-26 | 1, 9 |
| B22 | aip §4.3, §7.2, §11; dom §6; thr TB8; ADR-0010, 0013, 0018, 0021; V100–V107, Q19, Q36, Q47–Q49 | 1, 2, 5, 7, 8, 10, 12, 15 |
| B23 | ADR-0023 (supersedes 0022 and B19's WhatsApp-first accounts); flo §4, §8; thr TB3; SEC-04, SEC-09, SEC-10, SEC-14, SEC-19, SEC-21, SEC-41; facts V85, V90, V112–V121, Q51, Q52 | 1, 2, 8, 11, 12, 13 |
| B24 | dom §2 (roles), §10, §14; BP Context, problem 5 (24-hour window); flo §7, §8; ADR-0003, ADR-0018, ADR-0019; SEC-07, SEC-26, SEC-48; facts V200–V208, Q100; D7 prototype [`17` / 4 Monday](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-46); exact words, STOP rule and owners-only rule in design/d7/copy-review.md | 1, 3, 4, 5, 8, 9, 12, 13 |
| B25 | [plan](../plans/B25-monthly-pdf.md); dom §2, §3, §10; aip §9.1–9.2 (Batches comment); B31 plan; ADR-0009, 0013, 0018; V08, V122, V201, V227–V230, Q62, Q108, Q109; SEC-26, SEC-30, SEC-40 (SEC-15 moves to B34); flo §15; ADR-0051; code `system/reports/`, `packages/ai/src/{batch,report-comment}.ts` | 1, 3, 4, 5, 6, 8, 9, 10, 12, 14, 15 |
| Q110 | [plan](../plans/Q110-resent-statement.md); dom §3, §8; flo §10; ADR-0017; SEC-26; Q111; code `system/books/ingest.ts`, `openingOp` in `system/books/plan.ts`, migration `20261224140001` | 1, 3, 4, 7, 8, 12 |
| B26 | ADR-0026, ADR-0028, ADR-0051 (snapshots); code `system/reports/`; dom §11; flo §6, §13; thr TB10; SEC-10 (`requireFreshSession`), SEC-37, SEC-38, SEC-39, SEC-40, SEC-49 | 1, 12 |
| B27 | ADR-0006; dom §13; flo §5, §12; thr TB4; SEC-22, SEC-23; D7 prototype [`17` / 5 Payment](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-47); reminder words in design/d7/copy-review.md; Q68 | 8, 9, 11 |
| B28 | ADR-0006; aip §9; thr TB11; SEC-23, SEC-41 (`requireAdmin`, `admin:grant` from B23), SEC-42, SEC-48 | 1, 13 |
| B29 | ADR-0027, ADR-0028; thr §6; SEC-10 (`requireFreshSession`), SEC-31, SEC-49; V136, V137, V138, Q51, Q67; the privacy notice promises a person for WhatsApp requests | 12, 13 |
| B30 | SEC-14 | 12 |
| B31 | dom §2, §4, §10; flo §2, §10; ADR-0010, ADR-0018, ADR-0050; SEC-14, SEC-20, SEC-26; V201, V214, Q1, Q62, Q102; code `system/questions/`, `ug/questions.json`, SQL `owner_facts`, `period_facts`; [research](research/prototype-2-features.md); plan [B31](../plans/B31-owner-questions.md) | 1, 3, 4, 5, 8, 10, 12, 14 |
| B32 | dom §1, §4, §7, §9, §10; flo §3; ADR-0008, ADR-0017, ADR-0019 (its own ADR comes first); SEC-13, SEC-26, SEC-31; V217, V222, V223, Q103, Q104 | 1, 3, 5, 8, 9, 10, 12 |
| B33 | aip §3, §4.2, §8; dom §1, §8; ADR-0008; V36, Q46, Q53; the B12 row's code | 3, 5, 7, 10 |
| B34 | dom §2, §10; SEC-10, SEC-13; V224, Q105 | 1, 3, 12 |
| B35 | dom §2; ADR-0023, ADR-0026 (never offer `sacco_viewer`; both on the Stage D branch); SEC-10, SEC-18, SEC-26; V219; the F12 row | 1, 8, 12, 13 |
| B36 | B32's ADR; dom §4; V221 | 1, 3, 8, 12 |
| B37 | dom §12; V220, V226, Q1, Q3, Q15, Q101; [research](research/prototype-2-features.md) | 3, 4, 14 |
| B38 | dom §1; V215, V225 | 1, 3 |
| B39 | dom §2, §3 (cash account), §4, §7, §10; flo §2; ADR-0017, ADR-0018; SEC-26; Q62, Q106; [research](research/prototype-2-features.md#pos-the-cash-close-and-the-till) | 1, 3, 4, 5, 7, 8, 12 |
| B40 | dom §1, §3, §4, §10; rules design.md; V214, V215, V221, Q107; [research](research/prototype-2-features.md#pos-the-cash-close-and-the-till) | 1, 3, 4, 5, 8 |

## Stage F: frontend (Gate D2 passed 2026-12-24; rules: design.md)
Every F plan also reads its lines in the [accessibility spec](../design/review/a11y-spec.md) and in the report's [still open, by feature](../design/review/report.md#still-open-by-feature).

| ID | Read | Invariants |
|---|---|---|
| F01 | built (s205): [plan](../plans/F01-tokens-fonts-icons.md) Decisions and Result; V231–V235; SEC-12, SEC-46 | 3 |
| F02 | built (s207): [plan](../plans/F02-ui-primitives.md) Decisions and Result; ADR-0052; V236–V241 | 3, 7, 14 |
| F03 | the D2 direction; ADR-0025 (one CSS scene, `inspect.mjs --allow still-page`); skill design-taste-frontend; D6 frames [`16 Landing`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=155-761); its [copy and shot list](../design/d6/landing-copy.md) | — |
| F04 | ADR-0023; flo §4; D6 frames [`11 Account`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=103-43); SEC-09, SEC-10, SEC-21; facts V113, V115, V118, V120, Q51, Q52 (password rule: 8+ with lower, upper, digit, symbol; sign-up, sign-in, reset, Google, setup, Connect screens); D7 prototype [`17` / 1 Connect](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-43) | 12 |
| F05 | dom §10; D6 frames [`10 Core` / Home](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=78-43); `P Large text` is the 200% rule for every screen | 3 |
| F06 | dom §4, §5; D6 frames [`10 Core` / Transactions](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=80-1235) | 3, 6 |
| F07 | dom §6; flo §9; SEC-30; ADR-0025 (the signature move, own URL, Back closes at once, V132); skill vercel-react-view-transitions; D6 frames [`10 Core` / Transaction and proof](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=91-3428); D7 prototype [`17` / 6 A number opens its proof](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-48) (Figma uses one curve; the app uses two) | 5, 12 |
| F08 | flo §3; dom §5; D6 frames [`10 Core` / Needs your help](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=94-5901) (`P Saved`: toast with Undo) | 7, 9 |
| F09 | dom §10; ADR-0051; contract `reports.ts` (B25); D6 frames [`12 Reports` / Reports](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=105-43) (`P Numbers`, `W Month pointed at`: the chart's figures) | 3 |
| F10 | dom §12; D6 frames [`12 Reports` / Tax](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=112-1445) | 14 |
| F11 | dom §11; flo §13; SEC-39; D6 frames [`12 Reports` / Loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=113-2174) | 12 |
| F12 | ADR-0026; dom §2; SEC-10 (`requireFreshSession`), SEC-18; D6 frames [`13 Manage` / Team](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=123-43) | 1 |
| F13 | ADR-0027; ADR-0023 §4 (connected number, disconnect); SEC-31 (delete my data, delete my account); D6 frames [`13 Manage` / Settings](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-555) (owner; `P Staff`, `W Staff`, `P Accountant` and `P Staff, delete account` for the others, D-review) | 12 |
| F14 | dom §13; flo §12; D6 frames [`13 Manage` / Billing](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=124-1362); D7 prototype [`17` / 5 Payment](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=172-47) (the checking page needs its own words for a late shop) | 9 |
| F15 | thr TB11; SEC-41, SEC-42; D6 frames [`15 Admin`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-742) | 1, 13 |
| F16 | flo §6, §13; thr TB10; SEC-37, SEC-38; D6 frames [`14 Lender` / Shared loan pack](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=125-43) | 12 |

## Stage L: launch hardening
| ID | Read | Invariants |
|---|---|---|
| L1 | thr (re-walk all of §4, §5, §7); facts Q52 (sign-up enumeration, CAPTCHA) | all |
| L2 | BP §6 L2; aip §9 | 15 |
| L3 | SEC-28 | — |
| L4 | thr §6; SEC-35; ADR-0027, ADR-0028; V136, V137, V138, Q9, Q67; a contact address for "delete my data" (B23 s99) | 12 |
| L5 | BP §8, L5; ADR-0028; facts Q51 (domain, custom SMTP, publishing the Google app), CAPTCHA (ADR-0023) | all |
| L6 | ADR-0002; BP §2 (How it runs) | — |
