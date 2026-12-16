import {
  type DateWindow,
  type FilterField,
  type FilterPredicate,
  type GroupByDimension,
  type MetricName,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
} from "./schema.js";

export interface CompiledQuery {
  readonly sql: string;
  readonly ast: QueryAST;
  readonly isComparison: boolean;
  readonly table: "checkout_sessions";
}

const COLUMN_MAP: Record<FilterField | GroupByDimension, string> = {
  market: "market",
  device: "device",
  product_line: "product_line",
  event_date: "event_date",
};

const NUMERATOR_EXPR: Record<MetricName, string> = {
  checkout_conversion: "SUM(completed_order)",
  shipping_rate: "SUM(reached_shipping)",
  payment_rate: "SUM(reached_payment)",
  revenue_eur: "SUM(order_value_eur)",
  orders: "SUM(completed_order)",
  sessions: "COUNT(*)",
};

/**
 * Escapes string literals strictly for DuckDB SQL single-quoted strings.
 * Identifiers are never interpolated from user input; they come exclusively
 * from exhaustive whitelisted maps.
 */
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

function compileWhereClause(window: DateWindow, filters: readonly FilterPredicate[]): string {
  const conditions = [
    `event_date BETWEEN ${quoteSqlString(window.start)} AND ${quoteSqlString(window.end)}`,
    ...filters.map(compileFilter),
  ];
  return conditions.join("\n    AND ");
}

function compileMetricExpr(metric: MetricName, method: QueryAST["method"]): string {
  switch (method) {
    case "ratio_of_sums":
      return `${NUMERATOR_EXPR[metric]}::DOUBLE / NULLIF(COUNT(*), 0)`;
    case "sum":
      return `${NUMERATOR_EXPR[metric]}::DOUBLE`;
    case "count":
      return "COUNT(*)::DOUBLE";
    case "avg_of_ratios":
      return `${NUMERATOR_EXPR[metric]}::DOUBLE / NULLIF(COUNT(*), 0)`;
  }
}

function compileSingleWindowSelect(ast: QueryAST, window: DateWindow, indent = ""): string {
  const dims = ast.groupBy.map((d) => COLUMN_MAP[d]);
  const where = compileWhereClause(window, ast.filters);

  if (ast.method === "avg_of_ratios") {
    const dailyDims = dims.includes("event_date") ? dims : [...dims, "event_date"];
    const outerSelectDims = dims.length > 0 ? `${dims.join(", ")},\n${indent}  ` : "";
    const outerGroupBy = dims.length > 0 ? `\n${indent}GROUP BY ${dims.join(", ")}` : "";
    const innerMetric = compileMetricExpr(ast.metric, "avg_of_ratios");

    return [
      `${indent}SELECT`,
      `${indent}  ${outerSelectDims}AVG(daily_value) AS value,`,
      `${indent}  SUM(daily_sessions)::INTEGER AS sessions`,
      `${indent}FROM (`,
      `${indent}  SELECT`,
      `${indent}    ${dailyDims.join(", ")},`,
      `${indent}    ${innerMetric} AS daily_value,`,
      `${indent}    COUNT(*)::INTEGER AS daily_sessions`,
      `${indent}  FROM checkout_sessions`,
      `${indent}  WHERE ${where}`,
      `${indent}  GROUP BY ${dailyDims.join(", ")}`,
      `${indent}) AS daily_rates${outerGroupBy}`,
    ].join("\n");
  }

  const metricExpr = compileMetricExpr(ast.metric, ast.method);
  const selectCols = [...dims, `${metricExpr} AS value`, "COUNT(*)::INTEGER AS sessions"];
  const groupByClause = dims.length > 0 ? `\n${indent}GROUP BY ${dims.join(", ")}` : "";

  return [
    `${indent}SELECT`,
    `${indent}  ${selectCols.join(`,\n${indent}  `)}`,
    `${indent}FROM checkout_sessions`,
    `${indent}WHERE ${where}${groupByClause}`,
  ].join("\n");
}

/**
 * Pure, deterministic QueryAST -> DuckDB SQL compiler.
 * Validates the AST with Zod before emitting SQL.
 */
export function compileAstToSql(rawAst: QueryASTInput): CompiledQuery {
  const ast = QueryASTSchema.parse(rawAst);
  const dims = ast.groupBy.map((d) => COLUMN_MAP[d]);
  const limitClause = ast.limit !== undefined ? `\nLIMIT ${ast.limit}` : "";

  if (!ast.comparisonWindow) {
    const orderClause = dims.length > 0 ? `\nORDER BY ${dims.join(", ")}` : "";
    const sql = `${compileSingleWindowSelect(ast, ast.window)}${orderClause}${limitClause}`;
    return {
      sql,
      ast,
      isComparison: false,
      table: "checkout_sessions",
    };
  }

  const comparisonOrderClause =
    ast.orderBy === "delta_rel_asc"
      ? "\nORDER BY delta_rel ASC NULLS LAST"
      : ast.orderBy === "delta_rel_desc"
        ? "\nORDER BY delta_rel DESC NULLS LAST"
        : dims.length > 0
          ? `\nORDER BY ${dims.join(", ")}`
          : "";

  const baselineSubquery = compileSingleWindowSelect(ast, ast.comparisonWindow, "  ");
  const currentSubquery = compileSingleWindowSelect(ast, ast.window, "  ");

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
      "  b.sessions AS baseline_sessions,",
      "  c.sessions AS current_sessions",
      "FROM baseline_agg b",
      "CROSS JOIN current_agg c",
    ].join("\n");

    return {
      sql,
      ast,
      isComparison: true,
      table: "checkout_sessions",
    };
  }

  const joinCondition = dims.map((d) => `b.${d} = c.${d}`).join(" AND ");
  const selectDims = dims.map((d) => `COALESCE(c.${d}, b.${d}) AS ${d}`);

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
    "  b.sessions AS baseline_sessions,",
    "  c.sessions AS current_sessions",
    "FROM baseline_agg b",
    `FULL OUTER JOIN current_agg c ON ${joinCondition}${comparisonOrderClause}${limitClause}`,
  ].join("\n");

  return {
    sql,
    ast,
    isComparison: true,
    table: "checkout_sessions",
  };
}

/**
 * Compiles a bounded source-row sample query matching the active AST's window
 * and filters so the Inspector can display the exact backing sessions.
 */
export function compileSourceRowsSql(rawAst: QueryASTInput, limit = 25): string {
  const ast = QueryASTSchema.parse(rawAst);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const where = compileWhereClause(ast.window, ast.filters);

  return [
    "SELECT",
    "  session_id,",
    "  event_date,",
    "  market,",
    "  device,",
    "  product_line,",
    "  reached_shipping,",
    "  reached_payment,",
    "  completed_order,",
    "  order_value_eur",
    "FROM checkout_sessions",
    `WHERE ${where}`,
    "ORDER BY event_date DESC, session_id DESC",
    `LIMIT ${safeLimit}`,
  ].join("\n");
}
