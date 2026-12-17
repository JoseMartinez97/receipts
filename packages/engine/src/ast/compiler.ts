import {
  type F1Window,
  type FilterField,
  type FilterPredicate,
  type GroupByDimension,
  type MetricName,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
} from "./schema.js";

export type F1TableRef = "laps" | "pit_stops" | "results";

export interface CompiledQuery {
  readonly sql: string;
  readonly ast: QueryAST;
  readonly isComparison: boolean;
  readonly table: F1TableRef;
}

const COLUMN_MAP: Record<FilterField | GroupByDimension, string> = {
  driver_code: "driver_code",
  team_name: "team_name",
  compound: "compound",
  weather: "weather",
  circuit_short_name: "circuit_short_name",
  round_number: "round_number",
  season: "season",
  session_name: "session_name",
};

function tableForMetric(metric: MetricName): F1TableRef {
  if (metric === "avg_pit_lane_time") return "pit_stops";
  if (metric === "avg_lap_time" || metric === "clean_laps") return "laps";
  return "results";
}

function quoteSqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function compileFilter(predicate: FilterPredicate): string {
  const col = COLUMN_MAP[predicate.field];
  switch (predicate.op) {
    case "eq":
      return `${col} = ${quoteSqlString(predicate.value)}`;
    case "neq":
      return `${col} != ${quoteSqlString(predicate.value)}`;
    case "in": {
      const list = predicate.values.map(quoteSqlString).join(", ");
      return `${col} IN (${list})`;
    }
  }
}

function compileWindowConditions(window: F1Window, metric: MetricName): string[] {
  const conditions: string[] = [];

  if (window.kind === "rounds") {
    conditions.push(`season = ${window.season}`);
    conditions.push(`round_number BETWEEN ${window.fromRound} AND ${window.toRound}`);
  } else {
    conditions.push(`season = ${window.season}`);
    conditions.push(`round_number = ${window.round}`);
    conditions.push(`stint_number = ${window.stintNumber}`);
  }

  if (metric === "avg_pit_lane_time") {
    // Excludes SC pit-lane drive-throughs (< 15s) and red-flag stops (> 45s) documented in ADR 0003.
    conditions.push("lane_duration_s BETWEEN 15 AND 45");
  }

  return conditions;
}

function compileWhereClause(
  window: F1Window,
  filters: readonly FilterPredicate[],
  metric: MetricName,
): string {
  return [...compileWindowConditions(window, metric), ...filters.map(compileFilter)].join(
    "\n    AND ",
  );
}

function compileScalarValueExpr(metric: MetricName): string {
  switch (metric) {
    case "avg_lap_time":
      return "AVG(lap_duration_s)::DOUBLE";
    case "avg_pit_lane_time":
      return "AVG(lane_duration_s)::DOUBLE";
    case "points_total":
      return "SUM(points)::DOUBLE";
    case "points_per_round":
      return "(SUM(points)::DOUBLE / NULLIF(COUNT(DISTINCT round_number), 0))";
    case "gp_wins":
      return "COUNT(*) FILTER (WHERE position = 1 AND session_name = 'Race')::DOUBLE";
    case "gp_podiums":
      return "COUNT(*) FILTER (WHERE position <= 3 AND session_name = 'Race')::DOUBLE";
    case "clean_laps":
      return "COUNT(*)::DOUBLE";
  }
}

function compileSampleCountExpr(metric: MetricName): string {
  if (
    metric === "points_total" ||
    metric === "points_per_round" ||
    metric === "gp_wins" ||
    metric === "gp_podiums"
  ) {
    return "COUNT(DISTINCT round_number)::INTEGER";
  }
  return "COUNT(*)::INTEGER";
}

function compileSingleWindowSelect(
  ast: QueryAST,
  window: F1Window,
  filters: readonly FilterPredicate[],
  indent = "",
): string {
  const table = tableForMetric(ast.metric);
  const dims = ast.groupBy.map((d) => COLUMN_MAP[d]);
  const where = compileWhereClause(window, filters, ast.metric);

  if (ast.method === "avg_of_race_means") {
    const perRaceDims = dims.includes("session_key") ? dims : [...dims, "session_key"];
    const outerSelectDims = dims.length > 0 ? `${dims.join(", ")},\n${indent}  ` : "";
    const outerGroupBy = dims.length > 0 ? `\n${indent}GROUP BY ${dims.join(", ")}` : "";
    const rawCol = ast.metric === "avg_pit_lane_time" ? "lane_duration_s" : "lap_duration_s";

    return [
      `${indent}SELECT`,
      `${indent}  ${outerSelectDims}AVG(race_mean)::DOUBLE AS value,`,
      `${indent}  SUM(race_sample)::INTEGER AS sample_count`,
      `${indent}FROM (`,
      `${indent}  SELECT`,
      `${indent}    ${perRaceDims.join(", ")},`,
      `${indent}    AVG(${rawCol})::DOUBLE AS race_mean,`,
      `${indent}    COUNT(*)::INTEGER AS race_sample`,
      `${indent}  FROM ${table}`,
      `${indent}  WHERE ${where}`,
      `${indent}  GROUP BY ${perRaceDims.join(", ")}`,
      `${indent}) AS per_race_means${outerGroupBy}`,
    ].join("\n");
  }

  const valueExpr = compileScalarValueExpr(ast.metric);
  const sampleExpr = compileSampleCountExpr(ast.metric);
  const selectCols = [...dims, `${valueExpr} AS value`, `${sampleExpr} AS sample_count`];
  const groupByClause = dims.length > 0 ? `\n${indent}GROUP BY ${dims.join(", ")}` : "";

  return [
    `${indent}SELECT`,
    `${indent}  ${selectCols.join(`,\n${indent}  `)}`,
    `${indent}FROM ${table}`,
    `${indent}WHERE ${where}${groupByClause}`,
  ].join("\n");
}

function compileSingleOrderClause(ast: QueryAST, dims: readonly string[]): string {
  if (ast.orderBy === "value_asc") return "\nORDER BY value ASC NULLS LAST";
  if (ast.orderBy === "value_desc") return "\nORDER BY value DESC NULLS LAST";
  return dims.length > 0 ? `\nORDER BY ${dims.join(", ")}` : "";
}

function compileComparisonOrderClause(ast: QueryAST, dims: readonly string[]): string {
  if (ast.orderBy === "delta_abs_asc") return "\nORDER BY delta_abs ASC NULLS LAST";
  if (ast.orderBy === "delta_abs_desc") return "\nORDER BY delta_abs DESC NULLS LAST";
  if (ast.orderBy === "value_asc") return "\nORDER BY current_value ASC NULLS LAST";
  if (ast.orderBy === "value_desc") return "\nORDER BY current_value DESC NULLS LAST";
  return dims.length > 0 ? `\nORDER BY ${dims.join(", ")}` : "";
}

/**
 * Pure, deterministic QueryAST -> DuckDB SQL compiler for F1 snapshot tables.
 */
export function compileAstToSql(rawAst: QueryASTInput): CompiledQuery {
  const ast = QueryASTSchema.parse(rawAst);
  const table = tableForMetric(ast.metric);
  const dims = ast.groupBy.map((d) => COLUMN_MAP[d]);
  const limitClause = ast.limit !== undefined ? `\nLIMIT ${ast.limit}` : "";
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);

  if (!isComparison) {
    const orderClause = compileSingleOrderClause(ast, dims);
    const sql = `${compileSingleWindowSelect(ast, ast.window, ast.filters)}${orderClause}${limitClause}`;
    return { sql, ast, isComparison: false, table };
  }

  const baseWindow = ast.comparisonWindow ?? ast.window;
  const baseFilters = ast.comparisonFilters ?? ast.filters;
  const baselineSubquery = compileSingleWindowSelect(ast, baseWindow, baseFilters, "  ");
  const currentSubquery = compileSingleWindowSelect(ast, ast.window, ast.filters, "  ");

  if (dims.length === 0) {
    const sql = [
      "WITH baseline_agg AS (",
      baselineSubquery,
      "),",
      "current_agg AS (",
      currentSubquery,
      ")",
      "SELECT",
      "  b.value AS baseline_value,",
      "  c.value AS current_value,",
      "  (c.value - b.value) AS delta_abs,",
      "  (c.value - b.value) / NULLIF(b.value, 0) AS delta_rel,",
      "  b.sample_count AS baseline_sample,",
      "  c.sample_count AS current_sample",
      "FROM baseline_agg b",
      "CROSS JOIN current_agg c",
    ].join("\n");

    return { sql, ast, isComparison: true, table };
  }

  const joinCondition = dims.map((d) => `b.${d} = c.${d}`).join(" AND ");
  const selectDims = dims.map((d) => `COALESCE(c.${d}, b.${d}) AS ${d}`);
  const orderClause = compileComparisonOrderClause(ast, dims);

  const sql = [
    "WITH baseline_agg AS (",
    baselineSubquery,
    "),",
    "current_agg AS (",
    currentSubquery,
    ")",
    "SELECT",
    `  ${selectDims.join(",\n  ")},`,
    "  b.value AS baseline_value,",
    "  c.value AS current_value,",
    "  (c.value - b.value) AS delta_abs,",
    "  (c.value - b.value) / NULLIF(b.value, 0) AS delta_rel,",
    "  b.sample_count AS baseline_sample,",
    "  c.sample_count AS current_sample",
    "FROM baseline_agg b",
    `FULL OUTER JOIN current_agg c ON ${joinCondition}${orderClause}${limitClause}`,
  ].join("\n");

  return { sql, ast, isComparison: true, table };
}

/**
 * Compiles a bounded source-row sample query matching the active AST's window
 * and filters so the Inspector can display backing F1 laps, pit stops, or results.
 */
export function compileSourceRowsSql(rawAst: QueryASTInput, limit = 25): string {
  const ast = QueryASTSchema.parse(rawAst);
  const table = tableForMetric(ast.metric);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const where = compileWhereClause(ast.window, ast.filters, ast.metric);

  if (table === "pit_stops") {
    return [
      "SELECT",
      "  season, round_number, circuit_short_name, driver_code, team_name, lap_number, lane_duration_s, stop_duration_s",
      "FROM pit_stops",
      `WHERE ${where}`,
      "ORDER BY season DESC, round_number DESC, lap_number ASC",
      `LIMIT ${safeLimit}`,
    ].join("\n");
  }

  if (table === "results") {
    return [
      "SELECT",
      "  season, round_number, session_name, driver_code, team_name, position, points, number_of_laps, dnf",
      "FROM results",
      `WHERE ${where}`,
      "ORDER BY season DESC, round_number DESC, position ASC NULLS LAST",
      `LIMIT ${safeLimit}`,
    ].join("\n");
  }

  return [
    "SELECT",
    "  season, round_number, circuit_short_name, driver_code, team_name, stint_number, compound, weather, lap_number, lap_duration_s",
    "FROM laps",
    `WHERE ${where}`,
    "ORDER BY season DESC, round_number DESC, lap_number ASC",
    `LIMIT ${safeLimit}`,
  ].join("\n");
}
