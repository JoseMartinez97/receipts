# ADR 0001 — Verify structured claims in three layers

- **Status:** accepted
- **Date:** 2026-12-16

## Context

The product promise is that no number reaches the user unless the data backs it. LLMs fail with numbers in several distinct ways, and each needs a different check:

1. They state a value the data does not support.
2. They compute it with a plausible but wrong method — averaging daily conversion rates, comparing a 7-day window with a 30-day one, filtering on a segment that does not exist.
3. They state the right number inside a sentence that adds an invented one ("…because 64% abandon at payment").
4. They describe a real change with the wrong cause (Simpson's paradox: the total falls while every segment improves).

Free text cannot be checked reliably. So the model must return a **structured claim**: a `QueryAST`, the value, its unit, and the sentence.

## Decision

`verifyClaim(claim, executor)` runs three layers. Any `error` rejects the claim; `warning`s are printed on the receipt as caveats.

| Layer           | Check                                                                                                                                | Severity |
| :-------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :------- |
| 1 · Execution   | Re-run the AST, compare with a per-unit tolerance (0.05 pp for ratios, €0.01, ±0 for counts).                                        | error    |
| 2 · Methodology | AST lint (`AVG_OF_RATIOS`, `INCOMPARABLE_WINDOWS`, `OVERLAPPING_WINDOWS`, `PHANTOM_SEGMENT`).                                        | error    |
| 2 · Methodology | Simpson's paradox on each dimension the claim does not filter on.                                                                    | warning  |
| 3 · Prose       | Every number must equal the verified value at the precision it is written, or a window length; every date must be a window boundary. | error    |

Simpson's paradox is a warning, not an error: the aggregate change is real and the claim is true. What would be wrong is a causal explanation, and that is a job for the receipt's caveat, not for rejecting a true number.

Layer 3 grounds the prose against the **verified** value only. If Layer 1 fails, any number in the prose is ungrounded too, which is the honest result.

## Consequences

- Layer 1 alone would pass `avg_of_ratios` claims, because the claim reproduces its own wrong number; Layer 2 exists for that.
- Claims are scalar (no `groupBy`). A breakdown becomes several claims, one receipt each — which suits the UI.
- The Simpson check costs one extra query per unfiltered dimension (≈3–4 ms each on 25k rows).
- Layer 3 is deliberately strict and will reject harmless numbers ("top 3 markets"). Loosening it is a later, explicit decision rather than a silent gap.

---

## Addendum (2026-12-16) — Corrections, causal prose checks, and comparison endpoints

Three targeted extensions were added to `verifyClaim()` after Milestone 3 review:

1. **Recomputed truth (`correctedValue` & `correctedSql`):** Re-running a methodologically broken query (e.g., `AVG_OF_RATIOS` or `INCOMPARABLE_WINDOWS`) reproduces the wrong number, so displaying `Actual: <actualValue>` on a rejected receipt echoed the mistake. `VerificationResult` now optionally returns `correctedValue` and `correctedSql`, computed by fixing the AST (`method: "ratio_of_sums"` for `AVG_OF_RATIOS`; an immediately preceding equal-length `comparisonWindow` for `INCOMPARABLE_WINDOWS`; or `actualValue` directly for `VALUE_MISMATCH`). The receipt strikes through the headline value only on L1/L2 errors and shows `Correct: <correctedValue>` when available; on L3-only rejections, the headline stays intact and the offending token is struck through inline in the prose.
2. **Causal prose check (`CONTRADICTED_CAUSAL_PROSE` in Layer 3):** `SimpsonFinding` now carries the actual per-segment deltas (`subgroups`). Layer 3 conservatively splits the prose into clauses and flags `CONTRADICTED_CAUSAL_PROSE` (error) when a clause explicitly names segments of a Simpson dimension together with a direction verb (`fell`, `got worse`, `declined` vs `rose`, `improved`, `grew`) that contradicts those segments' actual deltas. Neutral prose or accurate subgroup descriptions remain `verified` with the `SIMPSON_PARADOX` warning.
3. **Comparison endpoint grounding in Layer 3 & window gating:** On comparison queries, Layer 3 now also grounds `baseline_value` and `current_value` from the Layer 1 row (at display scale and written precision), enabling natural prose like `"fell from 38.7% to 28.6% (−26.0%)"` while still rejecting forged endpoints. When Layer 2 already reports `INCOMPARABLE_WINDOWS` or `OVERLAPPING_WINDOWS`, the Simpson check is skipped so invalid window comparisons do not produce misleading subgroup warnings.

---

## Addendum (2026-12-29) — Layer 3 reads the whole sentence

Until now Layer 3 only checked numbers written in digits, plus causal claims once a Simpson reversal had been found. Three false sentences about a real result (Lawson 0.126s slower than Tsunoda, 2023 Dutch GP) came back `verified`: the comparison reversed, the same number given to Hamilton and Verstappen, and "losing five places".

1. **Direction (`CONTRADICTED_DIRECTION`):** the side a comparison favours, the sign of a delta and the order of "from X to Y" must match the data.
2. **Subject (`WRONG_SUBJECT`):** drivers, teams, race and metric must be the ones in the query, and each value must belong to the side it is given to.
3. **Numbers:** numbers written as words are read too, and a number must match a value of its own unit. A round number no longer backs up "24 points".
4. **Tyre and weather claims** are checked on that split whether or not there is a Simpson reversal.
5. **`inconclusive`, a third status:** the sentence is read with a closed vocabulary. A cause, a negation, an extra name or any unknown word raises `UNVERIFIABLE_PROSE`, and the claim goes to a person instead of being approved.

The trade-off is deliberate: true sentences with unusual wording come back `inconclusive`. Widening the vocabulary is safe only for words that cannot change what the sentence claims.

Known limits: English only; a sentence that names no period is accepted, because the receipt shows the query's window; naming a season when the query covers part of it is `inconclusive`.
