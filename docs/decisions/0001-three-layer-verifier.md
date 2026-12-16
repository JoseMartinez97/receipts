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
