import {
  type FilterField,
  PACE_METRICS,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
  roundsWindowLength,
} from "../ast/schema.js";
import { F1_DRIVER_NAMES } from "../dataset/f1.js";
import type { QueryExecutionResult, SqlRow } from "../worker/protocol.js";
import {
  detectSimpsonParadox,
  lintAstMethodology,
  lintStintSampleDisparity,
  type SubgroupDelta,
} from "./lint.js";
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

// ---------------------------------------------------------------- Layer 3

const NUMBER_RE = /(?<![A-Za-z])\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![A-Za-z])\d+(?:\.\d+)?/g;

function displayScale(value: number, unit: ClaimUnit): number {
  return unit === "relative_delta" ? value * 100 : value;
}

function matchesAtWrittenPrecision(token: string, value: number): boolean {
  const decimals = token.split(".")[1]?.length ?? 0;
  return Number(token) === Number(Math.abs(value).toFixed(decimals));
}

function extractWindowGroundedNumbers(ast: QueryAST): number[] {
  const nums: number[] = [];
  const windows = [ast.window, ast.comparisonWindow].filter(
    (w): w is NonNullable<typeof w> => w !== undefined,
  );
  for (const w of windows) {
    nums.push(w.season);
    if (w.kind === "rounds") {
      nums.push(w.fromRound, w.toRound, roundsWindowLength(w));
    } else {
      nums.push(w.round, w.stintNumber);
    }
  }
  return nums;
}

/**
 * Every number in the prose must come from the query result (`claimedValue`,
 * `baseline_value`, `current_value`, `delta_abs`, `delta_rel`), sample counts
 * (`baseline_sample`, `current_sample`, `sample_count`), or window metadata
 * (season, round, stint number). Anything else is flagged as fabricated.
 */
function checkProseGrounding(
  claim: StructuredClaim,
  verifiedValue: number | null,
  layer1Row?: SqlRow,
): VerificationIssue[] {
  const issues: VerificationIssue[] = [];

  const comparisonNumbers: number[] = [];
  if (verifiedValue !== null && layer1Row) {
    const baseVal = toNumber(layer1Row["baseline_value"]);
    const currVal = toNumber(layer1Row["current_value"]);
    const absVal = toNumber(layer1Row["delta_abs"]);
    const relVal = toNumber(layer1Row["delta_rel"]);
    const sampleVal = toNumber(layer1Row["sample_count"]);
    const baseSample = toNumber(layer1Row["baseline_sample"]);
    const currSample = toNumber(layer1Row["current_sample"]);
    if (baseVal !== null) comparisonNumbers.push(baseVal);
    if (currVal !== null) comparisonNumbers.push(currVal);
    if (absVal !== null) comparisonNumbers.push(absVal);
    if (relVal !== null) comparisonNumbers.push(relVal * 100);
    if (sampleVal !== null) comparisonNumbers.push(sampleVal);
    if (baseSample !== null) comparisonNumbers.push(baseSample);
    if (currSample !== null) comparisonNumbers.push(currSample);
  }

  const groundedValues = [
    ...(verifiedValue === null ? [] : [displayScale(verifiedValue, claim.unit)]),
    ...comparisonNumbers,
    ...extractWindowGroundedNumbers(claim.ast),
  ];

  for (const raw of claim.prose.match(NUMBER_RE) ?? []) {
    const token = raw.replaceAll(",", "");
    if (!groundedValues.some((v) => matchesAtWrittenPrecision(token, v))) {
      issues.push({
        layer: 3,
        code: "UNGROUNDED_PROSE_NUMBER",
        severity: "error",
        message: `"${raw}" in the prose does not match any verified query output or window number.`,
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------- Simpson & causal prose

export interface SimpsonFinding {
  readonly dimension: FilterField;
  readonly issue: VerificationIssue;
  readonly subgroups: readonly SubgroupDelta[];
  readonly aggregateDeltaAbs: number;
}

const SEGMENT_SYNONYMS: Record<string, RegExp> = {
  SOFT: /\bsofts?\b/i,
  MEDIUM: /\bmediums?\b/i,
  HARD: /\bhards?\b/i,
  INTERMEDIATE: /\b(intermediates?|inters?)\b/i,
  WET: /\bwets?\b/i,
  dry: /\bdry\b/i,
  wet: /\bwet\b/i,
};

const UNIVERSAL_COMPOUND_RE =
  /\b(every|each|all|both)\s+(tyre|tire|compound|compounds|tyres|tires)\b/i;
const FASTER_RE = /\b(faster|quicker|outperformed|beat|led|faster than|quicker than)\b/i;
const SLOWER_RE = /\b(slower|trailed|lagged|lost to|behind)\b/i;
const CLAUSE_SPLIT_RE =
  /[.!?;]+|\b(?:because|even though|although|though|while|whereas|despite)\b/i;

function entityAliases(filters: QueryAST["filters"] | undefined): RegExp[] {
  if (!filters || filters.length === 0) return [];
  const patterns: RegExp[] = [];
  for (const f of filters) {
    if (f.op === "eq") {
      if (f.field === "driver_code") {
        patterns.push(new RegExp(`\\b${f.value}\\b`, "i"));
        const fullName = F1_DRIVER_NAMES[f.value];
        if (fullName) {
          const last = fullName.split(" ").slice(-1)[0] ?? fullName;
          patterns.push(new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"));
        }
      } else {
        patterns.push(new RegExp(`\\b${f.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"));
      }
    }
  }
  return patterns;
}

function segmentMatchesClause(segment: string, clause: string): boolean {
  const re = SEGMENT_SYNONYMS[segment];
  if (re) return re.test(clause);
  return new RegExp(`\\b${segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(clause);
}

/**
 * Layer 3 causal prose check for F1 Simpson's paradox:
 * Flags when a clause names specific compounds (or asserts "on every/both compound(s)")
 * AND falsely attributes faster per-compound pace to the baseline entity when every
 * subgroup delta shows the subject (`current`) was actually faster (`deltaAbs < 0` on
 * lower-is-better timing metrics).
 */
function checkCausalProse(
  ast: QueryAST,
  prose: string,
  simpsonFindings: readonly SimpsonFinding[],
): VerificationIssue[] {
  if (simpsonFindings.length === 0) return [];
  const isLowerBetter = PACE_METRICS.has(ast.metric);
  const currentRegexes = entityAliases(ast.filters);
  const baselineRegexes = entityAliases(ast.comparisonFilters);

  const clauses = prose
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  const issues: VerificationIssue[] = [];
  const seen = new Set<string>();

  for (const finding of simpsonFindings) {
    for (const clause of clauses) {
      const mentionsUniversal =
        finding.dimension === "compound" && UNIVERSAL_COMPOUND_RE.test(clause);
      const matchedSegments = mentionsUniversal
        ? finding.subgroups
        : finding.subgroups.filter((s) => segmentMatchesClause(s.segment, clause));

      if (matchedSegments.length === 0) continue;

      const claimsFaster = FASTER_RE.test(clause);
      const claimsSlower = SLOWER_RE.test(clause);
      if (!claimsFaster && !claimsSlower) continue;

      const currentIdx = currentRegexes.map((r) => clause.search(r)).find((i) => i >= 0) ?? -1;
      const baselineIdx = baselineRegexes.map((r) => clause.search(r)).find((i) => i >= 0) ?? -1;

      // Who is claimed to be faster in this clause?
      // "TSU was faster than LAW on both compounds" -> baselinePos < currentPos with FASTER_RE
      // "LAW was slower than TSU on Soft and Hard" -> currentPos >= 0 with SLOWER_RE
      let claimedCurrentFaster: boolean | null = null;
      if (claimsFaster && baselineIdx >= 0 && (currentIdx === -1 || baselineIdx < currentIdx)) {
        claimedCurrentFaster = false;
      } else if (
        claimsSlower &&
        currentIdx >= 0 &&
        (baselineIdx === -1 || currentIdx < baselineIdx)
      ) {
        claimedCurrentFaster = false;
      } else if (
        claimsFaster &&
        currentIdx >= 0 &&
        (baselineIdx === -1 || currentIdx < baselineIdx)
      ) {
        claimedCurrentFaster = true;
      } else if (
        claimsSlower &&
        baselineIdx >= 0 &&
        (currentIdx === -1 || baselineIdx < currentIdx)
      ) {
        claimedCurrentFaster = true;
      }

      if (claimedCurrentFaster === null) continue;

      const contradicted = matchedSegments.filter((sub) => {
        if (sub.deltaAbs === 0) return false;
        const actualCurrentFaster = isLowerBetter ? sub.deltaAbs < 0 : sub.deltaAbs > 0;
        return actualCurrentFaster !== claimedCurrentFaster;
      });

      if (contradicted.length > 0) {
        const names = contradicted.map((s) => s.segment).join(", ");
        const key = `${finding.dimension}:${names}:${String(claimedCurrentFaster)}`;
        if (seen.has(key)) continue;
        seen.add(key);

        issues.push({
          layer: 3,
          code: "CONTRADICTED_CAUSAL_PROSE",
          severity: "error",
          message: `The prose claims ${claimedCurrentFaster ? "subject" : "rival"} pace was faster on ${names}, but the per-segment telemetry shows the opposite on every shared compound.`,
        });
      }
    }
  }

  return issues;
}

function isPinned(ast: QueryAST, field: FilterField): boolean {
  return ast.filters.some(
    (f) => f.field === field && (f.op === "eq" || (f.op === "in" && f.values.length === 1)),
  );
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

    const breakdown = await executor.queryAst({ ...ast, groupBy: [dimension] });
    const subgroups: SubgroupDelta[] = breakdown.rows.flatMap((row) => {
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

/**
 * Runs the 3-layer verification pipeline on an F1 structured claim:
 *   1. Execution — re-runs the QueryAST in DuckDB and checks the numeric match.
 *   2. Methodology — lints aggregation methods, round/stint windows, phantom segments,
 *      and checks unfiltered compound/weather dimensions for Simpson's paradox.
 *   3. Prose — checks every number in the sentence and detects contradicted causal prose.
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
  const layer3 = [
    ...checkProseGrounding(claim, layer1.issues.length === 0 ? layer1.actual : null, row0),
    ...checkCausalProse(claim.ast, claim.prose, simpsonFindings),
  ];

  const issues = [...layer1.issues, ...layer2, ...layer3];
  const correction = await computeCorrection(claim, layer1, layer1Result, layer2, executor);

  return {
    claimId: claim.id,
    status: issues.some((i) => i.severity === "error") ? "rejected" : "verified",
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
