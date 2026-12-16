import type { QueryASTInput } from "../ast/schema.js";
import { DATASET_WINDOWS } from "../dataset/schema.js";
import type { StructuredClaim } from "../verifier/schema.js";
import { StructuredClaimSchema } from "../verifier/schema.js";
import type { AstExecutor } from "../verifier/verify.js";

export type LiarTrapId =
  "avg_of_ratios" | "simpson_paradox" | "incomparable_windows" | "ungrounded_prose";

export interface LiarTrapFixture {
  readonly id: LiarTrapId;
  readonly label: string;
  readonly analystQuote: string;
  readonly explanation: string;
  readonly expectedStamp: "REJECTED" | "VERIFIED WITH CAVEATS";
  readonly claim: StructuredClaim;
}

/**
 * Builds the 4 deterministic Liar Mode traps against the active DuckDB executor
 * so each trap passes Layer-1 arithmetic and isolates its exact analytical flaw.
 */
export async function buildLiarTraps(executor: AstExecutor): Promise<LiarTrapFixture[]> {
  // 1. Average of daily ratios (L2: AVG_OF_RATIOS -> REJECTED)
  const avgAst: QueryASTInput = {
    metric: "checkout_conversion",
    method: "avg_of_ratios",
    window: DATASET_WINDOWS.current,
    filters: [{ field: "market", op: "eq", value: "DE" }],
  };
  const avgRes = await executor.queryAst(avgAst);
  const avgVal = Number(avgRes.rows[0]?.["value"] ?? 0);
  const avgPct = (avgVal * 100).toFixed(1);
  const avgQuote = `Germany's checkout conversion was ${avgPct}% from 2026-01-31 to 2026-03-01.`;

  // 2. Simpson's paradox (L2: SIMPSON_PARADOX warning -> VERIFIED WITH CAVEATS)
  const simpsonAst: QueryASTInput = {
    metric: "checkout_conversion",
    method: "ratio_of_sums",
    window: DATASET_WINDOWS.current,
    comparisonWindow: DATASET_WINDOWS.baseline,
    filters: [{ field: "market", op: "eq", value: "DE" }],
  };
  const simpsonRes = await executor.queryAst(simpsonAst);
  const simpsonDelta = Number(simpsonRes.rows[0]?.["delta_rel"] ?? 0);
  const simpsonPct = Math.abs(simpsonDelta * 100).toFixed(1);
  const simpsonQuote = `Germany's checkout conversion fell ${simpsonPct}% vs the previous 30 days because desktop and mobile both got worse.`;

  // 3. Incomparable windows: 30d vs 14d (L2: INCOMPARABLE_WINDOWS -> REJECTED)
  const windowAst: QueryASTInput = {
    metric: "checkout_conversion",
    method: "ratio_of_sums",
    window: DATASET_WINDOWS.current, // 30 days
    comparisonWindow: { start: "2026-01-17", end: "2026-01-30" }, // 14 days
    filters: [{ field: "market", op: "eq", value: "DE" }],
  };
  const windowRes = await executor.queryAst(windowAst);
  const windowDelta = Number(windowRes.rows[0]?.["delta_rel"] ?? 0);
  const windowPct = Math.abs(windowDelta * 100).toFixed(1);
  const windowQuote = `Germany's checkout conversion dropped ${windowPct}% over the last 30 days compared to the prior 14 days.`;

  // 4. Fabricated number in prose (L3: UNGROUNDED_PROSE_NUMBER -> REJECTED)
  const proseAst: QueryASTInput = {
    metric: "checkout_conversion",
    method: "ratio_of_sums",
    window: DATASET_WINDOWS.current,
    filters: [{ field: "market", op: "eq", value: "DE" }],
  };
  const proseRes = await executor.queryAst(proseAst);
  const proseVal = Number(proseRes.rows[0]?.["value"] ?? 0);
  const prosePct = (proseVal * 100).toFixed(1);
  const proseQuote = `Germany's checkout conversion was ${prosePct}% from 2026-01-31 to 2026-03-01, mostly because 64% of shoppers abandoned at payment.`;

  return [
    {
      id: "avg_of_ratios",
      label: "Trap 1/4 · Average of daily ratios",
      analystQuote: avgQuote,
      explanation:
        "The analyst averaged daily conversion rates instead of dividing total orders by total sessions. High-volume weekend days convert lower, so weighting every day equally distorts the true rate.",
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-avg-of-ratios",
        title: "DE checkout conversion (avg of daily ratios)",
        ast: avgAst,
        claimedValue: avgVal,
        unit: "ratio",
        prose: avgQuote,
      }),
    },
    {
      id: "simpson_paradox",
      label: "Trap 2/4 · Simpson's paradox",
      analystQuote: simpsonQuote,
      explanation:
        "The aggregate drop is real, so Layer 1 passes — but Layer 2 flags Simpson's paradox and Layer 3 rejects the false causal claim: both desktop and mobile actually improved while mobile traffic share surged from 26% to 75%.",
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-simpson-paradox",
        title: "DE checkout conversion drop",
        ast: simpsonAst,
        claimedValue: simpsonDelta,
        unit: "relative_delta",
        prose: simpsonQuote,
      }),
    },
    {
      id: "incomparable_windows",
      label: "Trap 3/4 · Incomparable time windows",
      analystQuote: windowQuote,
      explanation:
        "The analyst compared a 30-day window against a 14-day window. Unequal durations mix different weekday/weekend ratios and volume cycles, invalidating the period comparison.",
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-incomparable-windows",
        title: "DE checkout conversion (30d vs 14d)",
        ast: windowAst,
        claimedValue: windowDelta,
        unit: "relative_delta",
        prose: windowQuote,
      }),
    },
    {
      id: "ungrounded_prose",
      label: "Trap 4/4 · Invented number in prose",
      analystQuote: proseQuote,
      explanation:
        "The 28.6% headline matches DuckDB, so a value-only check would pass. Layer 3 audits every number in the sentence and catches the invented '64%' that never came from the query.",
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-ungrounded-prose",
        title: "DE checkout conversion + payment drop-off",
        ast: proseAst,
        claimedValue: proseVal,
        unit: "ratio",
        prose: proseQuote,
      }),
    },
  ];
}
