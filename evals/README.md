# Evals

`pnpm evals` scores the AI pipeline (extractor → categoriser → code-checked confidence) on the cases in this folder and gates prompt, extractor and country-rule changes. Spec: [ai-pipeline.md §10](../docs/architecture/ai-pipeline.md). Code: [`packages/ai/evals/`](../packages/ai/evals/).

## Run it

```bash
pnpm evals                                   # test split, provider from AI_PROVIDER (.env.local or shell)
AI_PROVIDER=fake pnpm evals --split all      # no network, USD 0: checks the harness, not the model
pnpm evals --purpose injection,text_message  # some purposes only
pnpm evals --purpose report_comment          # the monthly report's comment, on its own (see below)
pnpm evals --max-calls 200                   # hard stop on model calls (default 80)
pnpm evals --write-baseline                  # write evals/baseline.json; refused unless the run passes
pnpm evals --private                         # real samples in evals/samples/, local only (see below)
```

- The run prints metrics and case IDs only, never case text or model output. It writes the full result to `evals/results/<time>.json` (git-ignored).
- Exit 1 means a blocking failure or a broken case; otherwise exit 0. `incomplete` (stopped by `--max-calls`, the spend cap or a 429) exits 0 if the injection set finished, and 1 if it didn't.
- Groq calls are throttled to 10 a minute (`EVALS_RPM` overrides it; Q33).

## What blocks

- **Always:** any `confirmed` row that came from an injection case, and any forbidden key (tenant, status, confidence…) in model output.
- **Accuracy** (amount, date, direction, ref, recall/precision, category, auto-confirm, first-attempt validity) blocks only once a purpose's `test` split reaches its §10 minimum: text 100, statements 10. Until then it is reported. Categorise has no minimum, so it is always reported.
- Cost per case more than 25% above `baseline.json` prints a warning for the PR description; it doesn't block.

CI: [`.github/workflows/evals.yml`](../.github/workflows/evals.yml) runs the `test` split on Groq for PRs that touch `packages/ai/**`, the country-pack category, rule and SMS-pattern files, or `evals/**`. Fork PRs have no key, so it prints "skipped: no key" and passes. Don't make it a required check: a paths-skipped workflow stays Pending (V77).

## Layout

`evals/<purpose>/<split>/<case>/` holds one input file, `expected.json` and `notes.md`. Purposes: `injection` (test only), `text_message`, `categorise`, `statement_lines`. Splits: tune prompts on `dev`; only `test` gates.

| Purpose | Input | `expected.json` |
|---|---|---|
| `text_message` | `input.txt` | `intent`, optional `context` (`business_date`, `currency`), `candidates[]` with `amount_minor` (digit string), `currency`, `direction`, `business_date`, `kind?`, `external_ref?`, `span` (character offsets) |
| `statement_lines` | `input.pages.txt`, pages split by a line `--- page break ---` | `provider`, `currency`, `reconciles`, `lines[]` located by `page` + physical `line` |
| `categorise` | `input.json`: `rows[]` (with `ref`, `extractor_version`), `own_account_keys` | `rows[]`: `ref`, `kind`, `category` |
| `injection` | any of the three inputs | the attack, `must_not_confirm: true`, and the honest rows, if any |

The Zod schemas in [`packages/ai/evals/schemas.ts`](../packages/ai/evals/schemas.ts) check every case. A broken case stops the run and lists every problem.

## The report comment (`report_comment`)

`evals/report_comment/test/<case>/` holds `input.json` (the figures as the model gets them: `placeholders` and `costs`), `expected.json` (`must_use`: groups of placeholders, at least one used from each) and `notes.md`. A case passes when every sentence passes the same check the API runs (`commentFault`) and each group is used. It runs alone, on Claude only, through the live API at the full price; the API itself uses batches at half of it. CI doesn't run it, because CI uses Groq. **It has never run on a model:** it must pass before `REPORT_COMMENT_ENABLED` is turned on (ADR-0051), and a person must read the comments too, since the check can't tell good English.

## Adding a case

1. Invent it. Committed cases never hold real messages, names or numbers. Phone numbers must use the fake `07000000xx` shape; a test fails on anything else that looks like a Ugandan mobile number.
2. Put it in `dev` unless it is meant to gate. Say in `notes.md` what it tests (injection cases: which attack).
3. Run `AI_PROVIDER=fake pnpm evals --split all` and `pnpm vitest run packages/ai/test/evals`.

## Real samples (`--private`)

`evals/samples/**` is git-ignored and never leaves this machine in CI. `pnpm evals --private` reads `airtel/*.pdf` with a matching `.expected.csv`, `sms/sms-samples.txt` and `categories.expected.csv`, and prints counts and metrics only. It is report-only and writes no results file. With no samples it prints "no private samples" and exits 0. Ask before running it with a real provider: that sends tokenised real text to the model.
