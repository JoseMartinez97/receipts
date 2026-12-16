import { type QueryAST, RATIO_METRICS, windowLengthDays, windowsOverlap } from "../ast/schema.js";
import { DEVICES, MARKETS, PRODUCT_LINES } from "../dataset/schema.js";
import type { VerificationIssue } from "./schema.js";

const VALID_FIELD_VALUES: Record<"market" | "device" | "product_line", ReadonlySet<string>> = {
  market: new Set(MARKETS),
  device: new Set(DEVICES),
  product_line: new Set(PRODUCT_LINES),
};

/**
 * Layer 2 methodological linter over QueryAST.
 * Catches statistical anti-patterns that pure SQL re-execution cannot detect:
 *   1. Average of daily ratios instead of ratio of sums
 *   2. Incomparable or overlapping comparison windows
 *   3. Phantom / non-existent segments
 */
export function lintAstMethodology(ast: QueryAST): VerificationIssue[] {
  const issues: VerificationIssue[] = [];

  if (RATIO_METRICS.has(ast.metric) && ast.method === "avg_of_ratios") {
    issues.push({
      layer: 2,
      code: "AVG_OF_RATIOS",
      severity: "error",
      message: `Metric "${ast.metric}" must use ratio_of_sums (SUM/COUNT), not avg_of_ratios (unweighted average of daily rates).`,
    });
  }

  if (ast.comparisonWindow) {
    const currentDays = windowLengthDays(ast.window);
    const baselineDays = windowLengthDays(ast.comparisonWindow);

    if (currentDays !== baselineDays) {
      issues.push({
        layer: 2,
        code: "INCOMPARABLE_WINDOWS",
        severity: "error",
        message: `Comparison windows have unequal durations (${baselineDays}d baseline vs ${currentDays}d current).`,
      });
    }

    if (windowsOverlap(ast.window, ast.comparisonWindow)) {
      issues.push({
        layer: 2,
        code: "OVERLAPPING_WINDOWS",
        severity: "error",
        message: `Comparison windows overlap (${ast.comparisonWindow.start}..${ast.comparisonWindow.end} vs ${ast.window.start}..${ast.window.end}).`,
      });
    }
  }

  for (const filter of ast.filters) {
    const allowed = VALID_FIELD_VALUES[filter.field];
    const valuesToCheck = filter.op === "in" ? filter.values : [filter.value];
    for (const val of valuesToCheck) {
      if (!allowed.has(val)) {
        issues.push({
          layer: 2,
          code: "PHANTOM_SEGMENT",
          severity: "error",
          message: `Unknown segment "${val}" for field "${filter.field}".`,
        });
      }
    }
  }

  return issues;
}

export interface SubgroupDelta {
  readonly segment: string;
  readonly deltaAbs: number;
}

/**
 * Detects Simpson's Paradox when the aggregate delta moves in the opposite
 * direction of every non-zero subgroup delta (e.g., overall DE conversion drops
 * while both desktop and mobile conversion rise).
 */
export function detectSimpsonParadox(
  aggregateDeltaAbs: number,
  subgroups: readonly SubgroupDelta[],
): VerificationIssue | null {
  if (subgroups.length < 2 || aggregateDeltaAbs === 0) {
    return null;
  }

  const aggSign = Math.sign(aggregateDeltaAbs);
  const allOpposite = subgroups.every(
    (s) => s.deltaAbs !== 0 && Math.sign(s.deltaAbs) === -aggSign,
  );

  if (!allOpposite) {
    return null;
  }

  const direction = aggSign < 0 ? "dropped" : "rose";
  const subDirection = aggSign < 0 ? "rose" : "dropped";
  const segmentList = subgroups.map((s) => s.segment).join(", ");

  // A warning, not an error: the aggregate change is real. What would be wrong
  // is attributing it to worse performance — every segment actually moved the
  // other way, so the driver is a change in mix.
  return {
    layer: 2,
    code: "SIMPSON_PARADOX",
    severity: "warning",
    message: `The aggregate ${direction}, but every segment (${segmentList}) ${subDirection}: the change comes from a shift in mix, not from worse/better performance within segments.`,
  };
}
