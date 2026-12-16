import {
  type DateWindow,
  type FilterField,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
  RATIO_METRICS,
  windowLengthDays,
} from "../ast/schema.js";
import type { QueryExecutionResult, SqlRow } from "../worker/protocol.js";
import { detectSimpsonParadox, lintAstMethodology, type SubgroupDelta } from "./lint.js";
import {
  type ClaimUnit,
  type StructuredClaim,
  type StructuredClaimInput,
  StructuredClaimSchema,
  type VerificationIssue,
  type VerificationResult,
} from "./schema.js";

/** Anything that can run an AST: the browser worker client or the Node session. */
export interface AstExecutor {
  queryAst(ast: QueryASTInput): QueryExecutionResult | Promise<QueryExecutionResult>;
}

/** Maximum allowed |claimed - actual| per unit, in the unit's raw scale. */
const TOLERANCE: Record<ClaimUnit, number> = {
  ratio: 0.0005, // 0.05 percentage points
  relative_delta: 0.0005,
  absolute_delta: 0.0005,
  eur: 0.01,
  count: 0.5,
};

const SIMPSON_DIMENSIONS: readonly FilterField[] = ["device", "market", "product_line"];

function toNumber(value: SqlRow[string] | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Which column of the Layer-1 result row the claim's number refers to. */
function resultColumn(claim: StructuredClaim): string {
  if (!claim.ast.comparisonWindow) return "value";
  if (claim.unit === "relative_delta") return "delta_rel";
  if (claim.unit === "absolute_delta") return "delta_abs";
  return "current_value";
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
          message: "The claim's query returned no value, so the number cannot be backed by data.",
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

const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g;
const NUMBER_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;

function formatForUnit(value: number, unit: ClaimUnit): string {
  switch (unit) {
    case "ratio":
    case "relative_delta":
      return `${(value * 100).toFixed(1)}%`;
    case "absolute_delta":
      return `${(value * 100).toFixed(1)} pp`;
    case "eur":
      return `€${value.toFixed(2)}`;
    case "count":
      return String(Math.round(value));
  }
}

/** The number as a reader would see it in prose (percent units are ×100). */
function displayScale(value: number, unit: ClaimUnit): number {
  return unit === "eur" || unit === "count" ? value : value * 100;
}

/** True if `token` (as written, e.g. "26" or "26.1") is `value` rounded to the token's precision. */
function matchesAtWrittenPrecision(token: string, value: number): boolean {
  const decimals = token.split(".")[1]?.length ?? 0;
  return Number(token) === Number(Math.abs(value).toFixed(decimals));
}

/**
 * Every number in the prose must be grounded: either the verified value (at
 * the precision it is written), a window length in days, or a date that is a
 * window boundary. Anything else is a number the model made up.
 */
function checkProseGrounding(
  claim: StructuredClaim,
  verifiedValue: number | null,
): VerificationIssue[] {
  const windows = [claim.ast.window, claim.ast.comparisonWindow].filter(
    (w): w is NonNullable<typeof w> => w !== undefined,
  );
  const boundaryDates = new Set(windows.flatMap((w) => [w.start, w.end]));
  const issues: VerificationIssue[] = [];

  for (const date of claim.prose.match(ISO_DATE_RE) ?? []) {
    if (!boundaryDates.has(date)) {
      issues.push({
        layer: 3,
        code: "UNGROUNDED_PROSE_NUMBER",
        severity: "error",
        message: `The text mentions ${date}, which is not part of the query's time windows.`,
      });
    }
  }

  const proseWithoutDates = claim.prose.replace(ISO_DATE_RE, " ");
  const groundedValues = [
    ...(verifiedValue === null ? [] : [displayScale(verifiedValue, claim.unit)]),
    ...windows.map(windowLengthDays),
  ];

  for (const raw of proseWithoutDates.match(NUMBER_RE) ?? []) {
    const token = raw.replaceAll(",", "");
    if (!groundedValues.some((v) => matchesAtWrittenPrecision(token, v))) {
      issues.push({
        layer: 3,
        code: "UNGROUNDED_PROSE_NUMBER",
        severity: "error",
        message: `"${raw}" in the text does not match any verified number.`,
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------- Simpson

export interface SimpsonFinding {
  readonly dimension: FilterField;
  readonly issue: VerificationIssue;
}

function isPinned(ast: QueryAST, field: FilterField): boolean {
  return ast.filters.some(
    (f) => f.field === field && (f.op === "eq" || (f.op === "in" && f.values.length === 1)),
  );
}

/**
 * Checks every unfiltered dimension (`device`, `market`, `product_line`) for
 * Simpson's paradox on scalar ratio comparisons. Used by both `verifyClaim()`
 * and the web UI so detection stays in one place.
 */
export async function findSimpsonParadoxes(
  rawAst: QueryASTInput,
  executor: AstExecutor,
  aggregateResult?: QueryExecutionResult,
): Promise<SimpsonFinding[]> {
  const ast = QueryASTSchema.parse(rawAst);
  if (
    ast.groupBy.length > 0 ||
    !ast.comparisonWindow ||
    !RATIO_METRICS.has(ast.metric) ||
    ast.method !== "ratio_of_sums"
  ) {
    return [];
  }

  const agg = aggregateResult ?? (await executor.queryAst(ast));
  const aggregateDelta = toNumber(agg.rows[0]?.["delta_abs"]);
  if (aggregateDelta === null) return [];

  const findings: SimpsonFinding[] = [];
  for (const dimension of SIMPSON_DIMENSIONS) {
    if (isPinned(ast, dimension)) continue;
    const breakdown = await executor.queryAst({ ...ast, groupBy: [dimension] });
    const subgroups: SubgroupDelta[] = breakdown.rows.flatMap((row) => {
      const delta = toNumber(row["delta_abs"]);
      return delta === null ? [] : [{ segment: String(row[dimension]), deltaAbs: delta }];
    });
    const issue = detectSimpsonParadox(aggregateDelta, subgroups);
    if (issue) {
      const message = `By ${dimension}: ${issue.message.charAt(0).toLowerCase()}${issue.message.slice(1)}`;
      findings.push({ dimension, issue: { ...issue, message } });
    }
  }
  return findings;
}

async function checkSimpson(
  claim: StructuredClaim,
  layer1: QueryExecutionResult,
  executor: AstExecutor,
): Promise<VerificationIssue[]> {
  const findings = await findSimpsonParadoxes(claim.ast, executor, layer1);
  return findings.map((f) => f.issue);
}

function formatUtcIsoDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function shiftWindowImmediatelyBefore(window: DateWindow): DateWindow {
  const lenDays = windowLengthDays(window);
  const endMs = Date.parse(`${window.start}T00:00:00Z`) - 86_400_000;
  const startMs = endMs - (lenDays - 1) * 86_400_000;
  return {
    start: formatUtcIsoDate(startMs),
    end: formatUtcIsoDate(endMs),
  };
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

  if (hasAvgOfRatios || hasIncomparable) {
    const fixedComparison = hasIncomparable
      ? { comparisonWindow: shiftWindowImmediatelyBefore(claim.ast.window) }
      : {};
    let correctedAst: QueryASTInput;
    if (
      hasAvgOfRatios &&
      (claim.ast.metric === "checkout_conversion" ||
        claim.ast.metric === "shipping_rate" ||
        claim.ast.metric === "payment_rate")
    ) {
      correctedAst = {
        ...claim.ast,
        method: "ratio_of_sums",
        ...fixedComparison,
      };
    } else {
      correctedAst = {
        ...claim.ast,
        ...fixedComparison,
      };
    }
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
 * Runs the three verification layers on one structured claim:
 *   1. Execution — re-run the claim's AST and compare the number.
 *   2. Methodology — lint the AST (avg of ratios, windows, phantom segments)
 *      and look for Simpson's paradox across the dimensions not filtered on.
 *   3. Prose grounding — every number in the sentence must be a verified one.
 *
 * Any `error` rejects the claim. Layer 1 alone is not enough: a claim built on
 * `avg_of_ratios` reproduces its own (wrong) number perfectly.
 *
 * Throws a ZodError if `input` is not a well-formed claim.
 */
export async function verifyClaim(
  input: StructuredClaimInput,
  executor: AstExecutor,
): Promise<VerificationResult> {
  const claim = StructuredClaimSchema.parse(input);

  const layer1Result = await executor.queryAst(claim.ast);
  const layer1 = checkExecution(claim, layer1Result);
  const layer2 = [
    ...lintAstMethodology(claim.ast),
    ...(await checkSimpson(claim, layer1Result, executor)),
  ];
  const layer3 = checkProseGrounding(claim, layer1.issues.length === 0 ? layer1.actual : null);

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
