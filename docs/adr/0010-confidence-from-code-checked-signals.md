# ADR-0010: Confidence comes from signals that code checks, in integer basis points, from a versioned config

- **Status:** accepted (Gate A, 2026-12-14). This covers proposals **P2, P3 and P7** in [ai-pipeline.md](../architecture/ai-pipeline.md) §12.
- **Date:** 2026-12-12
- **Feature(s):** B15 (formula and categoriser); B09–B14 supply the signals; B17 tunes the weights; B21 shows the review questions
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- CLAUDE.md: confidence comes from deterministic signals (reconciliation, receipt↔statement match, rule hit), not from the model's own score. Below **0.8** the owner is asked (`needs_review`).
- Threats: an injected document tries to get a fake row confirmed (SEC-33); the model misreads an amount (SEC-34). See [threat-model.md](../security/threat-model.md).
- Facts ([facts.md](../facts.md) → Verified facts): structured outputs don't enforce numeric bounds (the SDK checks them client-side), and a refusal or `max_tokens` stop can return output that doesn't match the schema. So nothing the model returns is trusted as a number without our own check.
- The full formula, weights and hard rules are in [ai-pipeline.md](../architecture/ai-pipeline.md) §7. This ADR fixes the **rules of the formula**; the weights stay tunable.

## Decision
1. **Formula (P2):** `confidence_bp = min(extract_bp, class_bp)`, an integer from 0 to 10,000.
   - `extract_bp` asks "is the money movement right?" and `class_bp` asks "are the kind and category right?".
   - `needs_review` if `confidence_bp < 8000` **or** any hard rule fires (ai-pipeline.md §7.3); otherwise `confirmed`.
   - Stored `confidence = confidence_bp / 10000`, so CLAUDE.md's 0.8 is exactly 8,000 bp.
   - The minimum tells the owner which part to check: "Is the amount right?" or "Is this Stock or Expense?".
2. **Weights live in a versioned file**, `packages/ai/confidence/v1.json`. Each transaction stores its signals and `formula_version` in `confidence_signals`. Weights change only through a new `vN.json`, and the eval reports auto-confirm precision and review rate for the old and new versions side by side (ai-pipeline.md §10).
3. **The model copies, code parses (P3):**
   - the model returns `amount_text`, the amount exactly as printed, next to `amount_minor`;
   - code parses `amount_text` with the parser from [ADR-0008](0008-integer-money-minor-units.md);
   - if they agree: `amount_text_agrees` (+1,000 bp);
   - if `amount_text` parses but **disagrees**: hard rule, review;
   - if it doesn't parse: no bonus.
4. **Model flags can only lower confidence (P7):**
   - the model never returns a confidence number;
   - `legibility: poor` subtracts 2,000 bp;
   - `instructions_seen: true` is a hard rule, review;
   - nothing in the model's output can raise a score, choose a status, a tenant or an account.
5. **Hard rules** are the list in ai-pipeline.md §7.3. Among them: reconciliation failed, a new counterparty above UGX 500,000, a reversed direction, the bounds checks, "big and odd" amounts, and `refused` / `invalid_output`.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. min(extract, class) from code-checked signals, integer bp, versioned weights (chosen)** | Reproducible; explainable to the owner; an injected document can't raise its own score | Weights are guesses until B17 has real samples |
| B. The model's self-reported confidence | No formula to maintain | Not grounded in anything we can check; an injected document can set it high (SEC-33); CLAUDE.md rules it out |
| C. Weighted average of the two parts | Smooth scores | A strong part hides a weak one; the owner can't be asked a specific question |
| D. Product of the two parts as probabilities | Familiar maths | The weights aren't calibrated probabilities; two 0.9s give 0.81, which sits on the threshold by accident |
| E. Code-only parsing, no model | Fully deterministic | Impossible for photos and unknown statement layouts |

## Consequences
- **Good:**
  - Every confirmed row can say why it was confirmed.
  - Prompt injection can at most send a row to review, never confirm it.
- **Bad / accepted risks:**
  - The starting weights are uncalibrated. Real calibration waits for B17's eval sets, which wait for samples (Q10, Q11).
  - The review rate may be high in the first weeks, which costs owners time.
- **Revisit if:**
  - B17 auto-confirm precision drops below 98%;
  - pilot owners stop answering review questions (we track the answer rate);
  - a new signal (for example EFRIS FDN lookup, Q11) becomes available.

## Verification
- **B15 unit tests:**
  - the three worked examples in ai-pipeline.md §7.2 give 9,500, 7,000 and 8,000 bp;
  - each hard rule forces `needs_review` on an otherwise high score;
  - `amount_text` that disagrees forces review; `legibility: poor` lowers the score; no model field raises it.
- **B17 gates:** auto-confirm precision ≥ 98%; the injection set produces **0** confirmed rows.
