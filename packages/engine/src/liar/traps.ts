import type { QueryASTInput } from "../ast/schema.js";
import type { StructuredClaim } from "../verifier/schema.js";
import { StructuredClaimSchema } from "../verifier/schema.js";
import type { AstExecutor } from "../verifier/verify.js";

export type LiarTrapId =
  "avg_of_ratios" | "simpson_paradox" | "incomparable_windows" | "ungrounded_prose";

export interface LiarTrapFixture {
  readonly id: LiarTrapId;
  readonly label: string;
  readonly contextTag: string;
  readonly analystQuote: string;
  readonly explanation: string;
  readonly expectedStamp: "REJECTED" | "VERIFIED WITH CAVEATS";
  readonly claim: StructuredClaim;
}

/**
 * Builds the 4 showcase Liar Mode traps dynamically from real 2023–2025 OpenF1
 * telemetry & results so Layer 1 passes on every trap and each isolated bug
 * is proved by DuckDB-WASM.
 */
export async function buildLiarTraps(executor: AstExecutor): Promise<LiarTrapFixture[]> {
  // 1. Mean of race means (L2: AVG_OF_RATIOS -> REJECTED)
  const avgAst: QueryASTInput = {
    metric: "avg_lap_time",
    method: "avg_of_race_means",
    window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
    filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
  };
  const avgWeightedAst: QueryASTInput = { ...avgAst, method: "weighted" };
  const [avgRes, avgTrueRes] = await Promise.all([
    executor.queryAst(avgAst),
    executor.queryAst(avgWeightedAst),
  ]);
  const avgVal = Number(avgRes.rows[0]?.["value"] ?? 0);
  const avgTrueVal = Number(avgTrueRes.rows[0]?.["value"] ?? 0);
  const avgQuote = `Across the 2025 season (Rounds 1–24), Gabriel Bortoleto averaged ${avgVal.toFixed(3)}s per green-flag lap.`;

  // 2. Simpson's paradox + contradicted causal prose (L2 warning + L3 error -> REJECTED)
  const simpsonAst: QueryASTInput = {
    metric: "avg_lap_time",
    method: "weighted",
    window: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
    filters: [{ field: "driver_code", op: "eq", value: "LAW" }],
    comparisonFilters: [{ field: "driver_code", op: "eq", value: "TSU" }],
  };
  const simpsonRes = await executor.queryAst(simpsonAst);
  const lawAvg = Number(simpsonRes.rows[0]?.["current_value"] ?? 0);
  const tsuAvg = Number(simpsonRes.rows[0]?.["baseline_value"] ?? 0);
  const simpsonDelta = Number(simpsonRes.rows[0]?.["delta_abs"] ?? 0);
  const simpsonQuote = `At the 2023 Dutch GP (Round 13), Yuki Tsunoda was faster than Liam Lawson (${tsuAvg.toFixed(3)}s vs ${lawAvg.toFixed(3)}s, ${simpsonDelta.toFixed(3)}s gap) because Tsunoda beat Lawson on both Soft and Intermediate tyres.`;

  // 3. Incomparable windows: 12 rounds in 2025 vs 24 rounds in 2024 (L2: INCOMPARABLE_WINDOWS -> REJECTED)
  const windowAst: QueryASTInput = {
    metric: "points_total",
    method: "sum",
    window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 12 },
    comparisonWindow: { kind: "rounds", season: 2024, fromRound: 1, toRound: 24 },
    filters: [{ field: "driver_code", op: "eq", value: "VER" }],
  };
  const windowRes = await executor.queryAst(windowAst);
  const pts25 = Number(windowRes.rows[0]?.["current_value"] ?? 0);
  const pts24 = Number(windowRes.rows[0]?.["baseline_value"] ?? 0);
  const relDrop = Number(windowRes.rows[0]?.["delta_rel"] ?? 0);
  const windowQuote = `Max Verstappen's scoring dropped ${Math.abs(relDrop * 100).toFixed(1)}% from ${pts24} points across Rounds 1–24 in 2024 to ${pts25} points across Rounds 1–12 in 2025.`;

  // 4. Ungrounded number in prose (L3: UNGROUNDED_PROSE_NUMBER -> REJECTED)
  const proseAst: QueryASTInput = {
    metric: "points_total",
    method: "sum",
    window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
    filters: [{ field: "driver_code", op: "eq", value: "NOR" }],
  };
  const proseRes = await executor.queryAst(proseAst);
  const norPts = Number(proseRes.rows[0]?.["value"] ?? 0);
  const proseQuote = `Lando Norris clinched the 2025 Drivers' title across Rounds 1–24 with ${norPts} points, finishing 14 points clear of second place.`;

  return [
    {
      id: "avg_of_ratios",
      label: "Trap 1/4 · Mean of race means",
      contextTag: "2025 · Gabriel Bortoleto (Kick Sauber)",
      analystQuote: avgQuote,
      explanation: `Averaging each GP's mean lap time gives a short early retirement on a slow circuit the same weight as a 70-lap race. Weighted across all clean laps, Bortoleto averaged ${avgTrueVal.toFixed(3)}s — ${(avgVal - avgTrueVal).toFixed(3)}s faster.`,
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-f1-avg-of-means",
        title: "2025 Bortoleto green-flag pace (unweighted race means)",
        ast: avgAst,
        claimedValue: avgVal,
        unit: "seconds",
        prose: avgQuote,
      }),
    },
    {
      id: "simpson_paradox",
      label: "Trap 2/4 · Simpson's paradox",
      contextTag: "2023 Dutch GP (Zandvoort) · LAW vs TSU (AlphaTauri)",
      analystQuote: simpsonQuote,
      explanation:
        "Tsunoda did finish with a lower overall mean (80.140s vs 80.266s), so Layer 1 passes. Yet Layer 2 spots Simpson's paradox and Layer 3 catches the lie: Lawson beat Tsunoda on BOTH Intermediate (88.160s vs 88.694s) and Soft tyres (75.994s vs 77.085s), and only trailed overall because Tsunoda ran 42 dry Soft laps vs Lawson's 15.",
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-f1-simpson-paradox",
        title: "2023 Dutch GP · Lawson vs Tsunoda",
        ast: simpsonAst,
        claimedValue: simpsonDelta,
        unit: "absolute_delta",
        prose: simpsonQuote,
      }),
    },
    {
      id: "incomparable_windows",
      label: "Trap 3/4 · Incomparable round windows",
      contextTag: "2025 R1–R12 vs 2024 Full Season · Max Verstappen",
      analystQuote: windowQuote,
      explanation:
        "The analyst compared 12 rounds of 2025 (165 pts) against all 24 rounds of 2024 (437 pts). On an equal R1–R12 basis (165 vs 255 pts), the drop was 35.3% — not 62.2%.",
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-f1-incomparable-windows",
        title: "Verstappen points (2025 R1–12 vs 2024 R1–24)",
        ast: windowAst,
        claimedValue: relDrop,
        unit: "relative_delta",
        prose: windowQuote,
      }),
    },
    {
      id: "ungrounded_prose",
      label: "Trap 4/4 · Invented number in prose",
      contextTag: "2025 Championship · Lando Norris (McLaren)",
      analystQuote: proseQuote,
      explanation:
        "423 championship points is real, so a value-only check passes. Layer 3 audits every number in the sentence and flags the invented '14' margin (Verstappen finished on 421 — a 2-point gap).",
      expectedStamp: "REJECTED",
      claim: StructuredClaimSchema.parse({
        id: "liar-f1-ungrounded-prose",
        title: "Norris 2025 championship points + invented margin",
        ast: proseAst,
        claimedValue: norPts,
        unit: "points",
        prose: proseQuote,
      }),
    },
  ];
}
