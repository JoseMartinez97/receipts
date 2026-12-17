import {
  type FilterField,
  PACE_METRICS,
  type QueryAST,
  roundsWindowLength,
  windowsOverlap,
} from "../ast/schema.js";
import {
  F1_CIRCUITS,
  F1_COMPOUNDS,
  F1_DRIVER_CODES,
  F1_SESSION_NAMES,
  F1_TEAMS,
  F1_WEATHER_CONDITIONS,
} from "../dataset/f1.js";
import type { VerificationIssue } from "./schema.js";

const VALID_FIELD_VALUES: Record<FilterField, ReadonlySet<string>> = {
  driver_code: new Set(F1_DRIVER_CODES),
  team_name: new Set(F1_TEAMS),
  compound: new Set(F1_COMPOUNDS),
  weather: new Set(F1_WEATHER_CONDITIONS),
  circuit_short_name: new Set(F1_CIRCUITS),
  session_name: new Set(F1_SESSION_NAMES),
};

function filtersMatch(a: QueryAST["filters"], b: QueryAST["filters"] | undefined): boolean {
  if (!b || b.length === 0) return true;
  if (a.length !== b.length) return false;
  const norm = (list: QueryAST["filters"]) =>
    list
      .map((f) => `${f.field}:${f.op}:${f.op === "in" ? [...f.values].sort().join(",") : f.value}`)
      .sort()
      .join("|");
  return norm(a) === norm(b);
}

/**
 * Layer 2 methodological linter over F1 QueryAST:
 *   1. avg_of_race_means instead of weighted mean across all laps/stops
 *   2. Incomparable round counts (e.g. 12 rounds vs 24 rounds) or stints
 *   3. Overlapping windows on the same driver/team
 *   4. Phantom drivers, teams, circuits, compounds, or weather labels
 */
export function lintAstMethodology(ast: QueryAST): VerificationIssue[] {
  const issues: VerificationIssue[] = [];

  if (PACE_METRICS.has(ast.metric) && ast.method === "avg_of_race_means") {
    issues.push({
      layer: 2,
      code: "AVG_OF_RATIOS",
      severity: "error",
      message: `Metric "${ast.metric}" must use weighted aggregation across all clean observations, not avg_of_race_means (unweighted average of per-race means).`,
    });
  }

  if (ast.comparisonWindow) {
    if (ast.window.kind !== ast.comparisonWindow.kind) {
      issues.push({
        layer: 2,
        code: "INCOMPARABLE_WINDOWS",
        severity: "error",
        message: `Cannot compare a ${ast.comparisonWindow.kind} window against a ${ast.window.kind} window.`,
      });
    } else if (ast.window.kind === "rounds" && ast.comparisonWindow.kind === "rounds") {
      const currentRounds = roundsWindowLength(ast.window);
      const baselineRounds = roundsWindowLength(ast.comparisonWindow);
      if (currentRounds !== baselineRounds) {
        issues.push({
          layer: 2,
          code: "INCOMPARABLE_WINDOWS",
          severity: "error",
          message: `Comparison windows have unequal round counts (${baselineRounds} rounds in ${ast.comparisonWindow.season} vs ${currentRounds} rounds in ${ast.window.season}).`,
        });
      }
    }

    const sameEntities = filtersMatch(ast.filters, ast.comparisonFilters);
    if (sameEntities && windowsOverlap(ast.window, ast.comparisonWindow)) {
      issues.push({
        layer: 2,
        code: "OVERLAPPING_WINDOWS",
        severity: "error",
        message: "Comparison windows overlap for the same entity.",
      });
    }
  }

  const allFilters = [...ast.filters, ...(ast.comparisonFilters ?? [])];
  for (const filter of allFilters) {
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

/**
 * Layer 2 post-execution window fairness check for stint comparisons:
 * catches comparing a short low-fuel sprint stint (e.g. 7 laps) against a
 * long heavy-fuel stint (e.g. 47 laps).
 */
export function lintStintSampleDisparity(
  ast: QueryAST,
  baselineSample: number | null,
  currentSample: number | null,
): VerificationIssue[] {
  if (
    ast.window.kind !== "stint" ||
    ast.comparisonWindow?.kind !== "stint" ||
    baselineSample === null ||
    currentSample === null ||
    baselineSample <= 0 ||
    currentSample <= 0
  ) {
    return [];
  }

  const ratio = Math.max(baselineSample, currentSample) / Math.min(baselineSample, currentSample);
  if (ratio >= 2.0) {
    return [
      {
        layer: 2,
        code: "INCOMPARABLE_WINDOWS",
        severity: "error",
        message: `Stints differ by ${ratio.toFixed(1)}x in clean lap count (${currentSample} laps in Stint ${ast.window.stintNumber} vs ${baselineSample} laps in Stint ${ast.comparisonWindow.stintNumber}).`,
      },
    ];
  }
  return [];
}

export interface SubgroupDelta {
  readonly segment: string;
  readonly deltaAbs: number;
  readonly baselineValue?: number;
  readonly currentValue?: number;
  readonly baselineSample?: number;
  readonly currentSample?: number;
}

/**
 * Detects Simpson's Paradox when the aggregate delta moves in the opposite
 * direction of every shared subgroup delta (e.g., Driver A trails overall
 * despite beating Driver B on every shared tyre compound).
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

  const segmentList = subgroups.map((s) => s.segment).join(", ");
  return {
    layer: 2,
    code: "SIMPSON_PARADOX",
    severity: "warning",
    message: `Aggregate delta reverses across segments (${segmentList}): every subgroup points the opposite way, driven by compound/stint mix rather than raw pace.`,
  };
}
