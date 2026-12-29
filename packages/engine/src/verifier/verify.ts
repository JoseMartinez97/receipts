import {
  type FilterField,
  PACE_METRICS,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
} from "../ast/schema.js";
import type { QueryExecutionResult, SqlRow } from "../worker/protocol.js";
import {
  detectSimpsonParadox,
  lintAstMethodology,
  lintStintSampleDisparity,
  type SubgroupDelta,
} from "./lint.js";
import { checkProse, type SegmentDeltas, segmentDimensionsInProse } from "./prose.js";
import {
  type ClaimUnit,
  type StructuredClaim,
  type StructuredClaimInput,
  StructuredClaimSchema,
  type VerificationIssue,
  type VerificationResult,
} from "./schema.js";

export interface AstExecutor {
  queryAst(ast: QueryASTInput): QueryExecutionResult | Promise<QueryExecutionResult>;
}

const TOLERANCE: Record<ClaimUnit, number> = {
  seconds: 0.005,
  points: 0.1,
  points_per_round: 0.02,
  relative_delta: 0.002,
  absolute_delta: 0.005,
  count: 0.5,
};

const SIMPSON_DIMENSIONS: readonly FilterField[] = ["compound", "weather"];

function toNumber(value: SqlRow[string] | undefined): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function resultColumn(claim: StructuredClaim): string {
  const isComparison = Boolean(claim.ast.comparisonWindow || claim.ast.comparisonFilters);
  if (!isComparison) return "value";
  if (claim.unit === "relative_delta") return "delta_rel";
  if (claim.unit === "absolute_delta") return "delta_abs";
  return "current_value";
}

function formatForUnit(value: number, unit: ClaimUnit): string {
  switch (unit) {
    case "seconds":
      return `${value.toFixed(3)}s`;
    case "points":
      return `${Number.isInteger(value) ? String(value) : value.toFixed(1)} pts`;
    case "points_per_round":
      return `${value.toFixed(2)} pts/rd`;
    case "relative_delta":
      return `${(value * 100).toFixed(1)}%`;
    case "absolute_delta":
      return `${value > 0 ? "+" : ""}${value.toFixed(3)}s`;
    case "count":
      return String(Math.round(value));
  }
}

// ---------------------------------------------------------------- Layer 1

function checkExecution(
  claim: StructuredClaim,
  result: QueryExecutionResult,
): { actual: number | null; issues: VerificationIssue[] } {
  const actual = toNumber(result.rows[0]?.[resultColumn(claim)]);
  if (actual === null) {
    return {
      actual,
      issues: [
        {
          layer: 1,
          code: "EMPTY_RESULT",
          severity: "error",
          message: "The claim's query returned no rows, so the number cannot be backed by data.",
        },
      ],
    };
  }
  if (Math.abs(claim.claimedValue - actual) > TOLERANCE[claim.unit]) {
    return {
      actual,
      issues: [
        {
          layer: 1,
          code: "VALUE_MISMATCH",
          severity: "error",
          message: `Claimed ${formatForUnit(claim.claimedValue, claim.unit)}, but the query returns ${formatForUnit(actual, claim.unit)}.`,
        },
      ],
    };
  }
  return { actual, issues: [] };
}

// ---------------------------------------------------------------- Segments & Simpson

export interface SimpsonFinding {
  readonly dimension: FilterField;
  readonly issue: VerificationIssue;
  readonly subgroups: readonly SubgroupDelta[];
  readonly aggregateDeltaAbs: number;
}

function isPinned(ast: QueryAST, field: FilterField): boolean {
  return ast.filters.some(
    (f) => f.field === field && (f.op === "eq" || (f.op === "in" && f.values.length === 1)),
  );
}

/** Per-segment deltas of a comparison, keeping only segments with enough laps on both sides. */
async function loadSegmentDeltas(
  ast: QueryAST,
  dimension: FilterField,
  executor: AstExecutor,
): Promise<SubgroupDelta[]> {
  const breakdown = await executor.queryAst({ ...ast, groupBy: [dimension] });
  return breakdown.rows.flatMap((row) => {
    const delta = toNumber(row["delta_abs"]);
    const baseSample = toNumber(row["baseline_sample"]);
    const currSample = toNumber(row["current_sample"]);
    const baseVal = toNumber(row["baseline_value"]);
    const currVal = toNumber(row["current_value"]);
    if (delta === null || baseVal === null || currVal === null) return [];
    if (baseSample !== null && baseSample < 3) return [];
    if (currSample !== null && currSample < 3) return [];
    return [
      {
        segment: String(row[dimension]),
        deltaAbs: delta,
        baselineValue: baseVal,
        currentValue: currVal,
        ...(baseSample !== null ? { baselineSample: baseSample } : {}),
        ...(currSample !== null ? { currentSample: currSample } : {}),
      },
    ];
  });
}

function canSplit(ast: QueryAST): boolean {
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);
  return isComparison && ast.metric === "avg_lap_time" && ast.method === "weighted";
}

/** Loads the breakdowns the sentence talks about, so claims about a tyre are checked on that tyre. */
async function loadSegmentsForProse(
  claim: StructuredClaim,
  findings: readonly SimpsonFinding[],
  executor: AstExecutor,
): Promise<SegmentDeltas> {
  const segments: SegmentDeltas = {};
  if (!canSplit(claim.ast)) return segments;
  for (const dimension of segmentDimensionsInProse(claim.prose)) {
    if (isPinned(claim.ast, dimension)) continue;
    segments[dimension] =
      findings.find((f) => f.dimension === dimension)?.subgroups ??
      (await loadSegmentDeltas(claim.ast, dimension, executor));
  }
  return segments;
}

/**
 * Checks unfiltered dimensions (`compound`, `weather`) for Simpson's paradox
 * on weighted timing/pace comparisons (`comparisonWindow` or `comparisonFilters`).
 */
export async function findSimpsonParadoxes(
  rawAst: QueryASTInput,
  executor: AstExecutor,
  aggregateResult?: QueryExecutionResult,
): Promise<SimpsonFinding[]> {
  const ast = QueryASTSchema.parse(rawAst);
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);
  if (
    ast.groupBy.length > 0 ||
    !isComparison ||
    !PACE_METRICS.has(ast.metric) ||
    ast.method !== "weighted"
  ) {
    return [];
  }

  const agg = aggregateResult ?? (await executor.queryAst(ast));
  const aggregateDelta = toNumber(agg.rows[0]?.["delta_abs"]);
  if (aggregateDelta === null) return [];

  const findings: SimpsonFinding[] = [];
  for (const dimension of SIMPSON_DIMENSIONS) {
    if (dimension === "compound" && ast.metric !== "avg_lap_time") continue;
    if (dimension === "weather" && ast.metric !== "avg_lap_time") continue;
    if (isPinned(ast, dimension)) continue;

    const subgroups = await loadSegmentDeltas(ast, dimension, executor);
    const issue = detectSimpsonParadox(aggregateDelta, subgroups);
    if (issue) {
      const message = `By ${dimension}: ${issue.message.charAt(0).toLowerCase()}${issue.message.slice(1)}`;
      findings.push({
        dimension,
        issue: { ...issue, message },
        subgroups,
        aggregateDeltaAbs: aggregateDelta,
      });
    }
  }
  return findings;
}

async function computeCorrection(
  claim: StructuredClaim,
  layer1: { actual: number | null; issues: VerificationIssue[] },
  layer1Result: QueryExecutionResult,
  layer2Issues: readonly VerificationIssue[],
  executor: AstExecutor,
): Promise<{ correctedValue?: number; correctedSql?: string }> {
  const hasAvgOfRatios = layer2Issues.some((i) => i.code === "AVG_OF_RATIOS");
  const hasIncomparable = layer2Issues.some((i) => i.code === "INCOMPARABLE_WINDOWS");
  const hasValueMismatch = layer1.issues.some((i) => i.code === "VALUE_MISMATCH");

  if (hasAvgOfRatios) {
    const correctedAst: QueryASTInput =
      claim.ast.metric === "avg_lap_time" || claim.ast.metric === "avg_pit_lane_time"
        ? { ...claim.ast, method: "weighted" }
        : claim.ast;
    const correctedRes = await executor.queryAst(correctedAst);
    const correctedValue = toNumber(correctedRes.rows[0]?.[resultColumn(claim)]);
    if (correctedValue !== null) {
      return { correctedValue, correctedSql: correctedRes.sql };
    }
    return {};
  }

  if (
    hasIncomparable &&
    claim.ast.window.kind === "rounds" &&
    claim.ast.comparisonWindow?.kind === "rounds"
  ) {
    const matchedBaseline = {
      kind: "rounds" as const,
      season: claim.ast.comparisonWindow.season,
      fromRound: claim.ast.window.fromRound,
      toRound: claim.ast.window.toRound,
    };
    const correctedAst: QueryASTInput = {
      ...claim.ast,
      comparisonWindow: matchedBaseline,
    };
    const correctedRes = await executor.queryAst(correctedAst);
    const correctedValue = toNumber(correctedRes.rows[0]?.[resultColumn(claim)]);
    if (correctedValue !== null) {
      return { correctedValue, correctedSql: correctedRes.sql };
    }
    return {};
  }

  if (hasValueMismatch && layer1.actual !== null) {
    return { correctedValue: layer1.actual, correctedSql: layer1Result.sql };
  }

  return {};
}

// ---------------------------------------------------------------- Public API

function statusFor(issues: readonly VerificationIssue[]): VerificationResult["status"] {
  if (issues.some((i) => i.severity === "error")) return "rejected";
  return issues.some((i) => i.severity === "inconclusive") ? "inconclusive" : "verified";
}

/**
 * Runs the 3-layer verification pipeline on an F1 structured claim:
 *   1. Execution — re-runs the QueryAST in DuckDB and checks the numeric match.
 *   2. Methodology — lints aggregation methods, round/stint windows, phantom segments,
 *      and checks unfiltered compound/weather dimensions for Simpson's paradox.
 *   3. Prose — checks numbers, names, period and direction. A sentence the rules cannot
 *      fully read is `inconclusive`, never `verified`.
 */
export async function verifyClaim(
  input: StructuredClaimInput,
  executor: AstExecutor,
): Promise<VerificationResult> {
  const claim = StructuredClaimSchema.parse(input);

  const layer1Result = await executor.queryAst(claim.ast);
  const layer1 = checkExecution(claim, layer1Result);

  const row0 = layer1Result.rows[0];
  const baseSample = toNumber(row0?.["baseline_sample"]);
  const currSample = toNumber(row0?.["current_sample"]);

  const lintIssues = [
    ...lintAstMethodology(claim.ast),
    ...lintStintSampleDisparity(claim.ast, baseSample, currSample),
  ];

  const hasInvalidWindows = lintIssues.some(
    (i) => i.code === "INCOMPARABLE_WINDOWS" || i.code === "OVERLAPPING_WINDOWS",
  );
  const simpsonFindings = hasInvalidWindows
    ? []
    : await findSimpsonParadoxes(claim.ast, executor, layer1Result);

  const layer2 = [...lintIssues, ...simpsonFindings.map((f) => f.issue)];
  const layer3 = checkProse({
    claim,
    verifiedValue: layer1.issues.length === 0 ? layer1.actual : null,
    row: row0,
    segments: await loadSegmentsForProse(claim, simpsonFindings, executor),
  });

  const found = [...layer1.issues, ...layer2, ...layer3];
  // A doubt about the wording adds nothing once the claim is known to be wrong.
  const issues = found.some((i) => i.severity === "error")
    ? found.filter((i) => i.severity !== "inconclusive")
    : found;
  const correction = await computeCorrection(claim, layer1, layer1Result, layer2, executor);

  return {
    claimId: claim.id,
    status: statusFor(issues),
    actualValue: layer1.actual,
    claimedValue: claim.claimedValue,
    issues,
    sql: layer1Result.sql,
    ...(correction.correctedValue !== undefined
      ? { correctedValue: correction.correctedValue }
      : {}),
    ...(correction.correctedSql !== undefined ? { correctedSql: correction.correctedSql } : {}),
  };
}
