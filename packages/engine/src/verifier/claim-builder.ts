import {
  type F1Window,
  type FilterPredicate,
  type MetricName,
  PACE_METRICS,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
} from "../ast/schema.js";
import { F1_DRIVER_NAMES, findF1Race } from "../dataset/f1.js";
import type { QueryExecutionResult, SqlRow } from "../worker/protocol.js";
import { type ClaimUnit, type StructuredClaim, StructuredClaimSchema } from "./schema.js";

const METRIC_TITLES: Record<MetricName, string> = {
  avg_lap_time: "Average green-flag lap time",
  avg_pit_lane_time: "Average pit-lane duration",
  points_total: "Championship points",
  points_per_round: "Points per round",
  gp_wins: "Grand Prix wins",
  gp_podiums: "Grand Prix podiums",
  clean_laps: "Clean racing laps",
};

function toFiniteNumber(value: SqlRow[string] | undefined): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatFilterLabel(f: FilterPredicate): string {
  const vals = f.op === "in" ? f.values : [f.value];
  if (f.field === "driver_code") {
    return vals.map((code) => F1_DRIVER_NAMES[code] ?? code).join(" & ");
  }
  return vals.join(" & ");
}

function describeFilters(filters: readonly FilterPredicate[]): string {
  if (filters.length === 0) return "across the field";
  const parts: string[] = [];
  for (const f of filters) {
    const label = formatFilterLabel(f);
    if (f.field === "driver_code") parts.push(`for ${label}`);
    else if (f.field === "team_name") parts.push(`for ${label}`);
    else if (f.field === "compound") parts.push(`on ${label} tyres`);
    else if (f.field === "weather") parts.push(`in ${label} conditions`);
    else if (f.field === "circuit_short_name") parts.push(`at ${label}`);
    else parts.push(`in ${label}`);
  }
  return parts.join(" ");
}

function describeWindow(w: F1Window): string {
  if (w.kind === "stint") {
    const race = findF1Race(w.season, w.round);
    const gp = race ? race.name : `Round ${w.round}`;
    return `in the ${w.season} ${gp} (Round ${w.round}, Stint ${w.stintNumber})`;
  }
  if (w.fromRound === w.toRound) {
    const race = findF1Race(w.season, w.fromRound);
    const gp = race ? `${race.name} (Round ${w.fromRound})` : `Round ${w.fromRound}`;
    return `at the ${w.season} ${gp}`;
  }
  if (w.fromRound === 1 && w.toRound >= (w.season === 2023 ? 22 : 24)) {
    return `across the ${w.season} season (Rounds 1–${w.toRound})`;
  }
  return `in ${w.season} (Rounds ${w.fromRound}–${w.toRound})`;
}

export function unitForScalar(ast: QueryAST): ClaimUnit {
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);
  if (isComparison) {
    return PACE_METRICS.has(ast.metric) ? "absolute_delta" : "relative_delta";
  }
  if (PACE_METRICS.has(ast.metric)) return "seconds";
  if (ast.metric === "points_total") return "points";
  if (ast.metric === "points_per_round") return "points_per_round";
  return "count";
}

function formatEndpoint(value: number, metric: MetricName): string {
  if (PACE_METRICS.has(metric)) return `${value.toFixed(3)}s`;
  if (metric === "points_total") {
    return Number.isInteger(value) ? `${value} points` : `${value.toFixed(1)} points`;
  }
  if (metric === "points_per_round") return `${value.toFixed(2)} pts/rd`;
  return Math.round(value).toLocaleString("en-US");
}

function buildProse(ast: QueryAST, value: number, unit: ClaimUnit, row: SqlRow): string {
  const metricTitle = METRIC_TITLES[ast.metric];
  const scope = describeFilters(ast.filters);
  const winLabel = describeWindow(ast.window);
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);

  if (isComparison) {
    const baseVal = toFiniteNumber(row["baseline_value"]);
    const currVal = toFiniteNumber(row["current_value"]);
    const baseDesc = ast.comparisonFilters?.length
      ? `vs ${describeFilters(ast.comparisonFilters).replace(/^for /, "")}`
      : ast.comparisonWindow
        ? `vs ${describeWindow(ast.comparisonWindow)}`
        : "vs baseline";

    if (unit === "absolute_delta" && baseVal !== null && currVal !== null) {
      const sign = value > 0 ? "+" : value < 0 ? "−" : "";
      const cmpWord = value < -0.002 ? "was faster" : value > 0.002 ? "was slower" : "matched pace";
      return `${metricTitle} ${scope} ${cmpWord} ${baseDesc} ${winLabel} (${currVal.toFixed(3)}s vs ${baseVal.toFixed(3)}s, ${sign}${Math.abs(value).toFixed(3)}s).`;
    }

    const absPct = `${Math.abs(value * 100).toFixed(1)}%`;
    const verb = value < -0.002 ? "fell" : value > 0.002 ? "rose" : "held steady";
    if (ast.comparisonFilters && baseVal !== null && currVal !== null) {
      // Two subjects, not one that changed over time: "rose from" would credit one with both.
      const word = value < -0.002 ? "were lower" : value > 0.002 ? "were higher" : "were level";
      const signed = value < 0 ? `−${absPct}` : `+${absPct}`;
      return `${metricTitle} ${scope} ${word} ${baseDesc} ${winLabel} (${formatEndpoint(currVal, ast.metric)} vs ${formatEndpoint(baseVal, ast.metric)}, ${signed}).`;
    }
    if (baseVal !== null && currVal !== null) {
      const signed = value < 0 ? `−${absPct}` : `+${absPct}`;
      return `${metricTitle} ${scope} ${verb} from ${formatEndpoint(baseVal, ast.metric)} to ${formatEndpoint(currVal, ast.metric)} (${signed}) ${winLabel} ${baseDesc}.`;
    }
    return `${metricTitle} ${scope} ${verb} ${absPct} ${winLabel} ${baseDesc}.`;
  }

  return `${metricTitle} ${scope} ${winLabel} was ${formatEndpoint(value, ast.metric)}.`;
}

/**
 * Builds a structured verifiable claim from a scalar QueryAST and its live
 * DuckDB result row. Returns null when `groupBy` is non-empty or empty rows.
 */
export function buildClaimFromResult(
  rawAst: QueryASTInput,
  result: QueryExecutionResult,
): StructuredClaim | null {
  const ast = QueryASTSchema.parse(rawAst);
  if (ast.groupBy.length > 0) return null;

  const row = result.rows[0];
  if (!row) return null;

  const unit = unitForScalar(ast);
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);
  const col = isComparison ? (unit === "absolute_delta" ? "delta_abs" : "delta_rel") : "value";

  const val = toFiniteNumber(row[col]);
  if (val === null) return null;

  const scope = describeFilters(ast.filters);
  const title = `${METRIC_TITLES[ast.metric]} ${scope}`.slice(0, 96);

  return StructuredClaimSchema.parse({
    id: `query-${ast.metric}`,
    title,
    ast,
    claimedValue: val,
    unit,
    prose: buildProse(ast, val, unit, row),
  });
}
