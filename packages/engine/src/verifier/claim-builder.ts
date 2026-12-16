import {
  type FilterPredicate,
  type MetricName,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
  RATIO_METRICS,
  windowLengthDays,
} from "../ast/schema.js";
import type { QueryExecutionResult, SqlRow } from "../worker/protocol.js";
import { type ClaimUnit, type StructuredClaim, StructuredClaimSchema } from "./schema.js";

const METRIC_TITLES: Record<MetricName, string> = {
  checkout_conversion: "Checkout conversion",
  shipping_rate: "Shipping step rate",
  payment_rate: "Payment step rate",
  revenue_eur: "Revenue",
  orders: "Completed orders",
  sessions: "Checkout sessions",
};

const MARKET_NAMES: Record<string, string> = {
  DE: "Germany",
  ES: "Spain",
  FR: "France",
  IT: "Italy",
  NL: "the Netherlands",
  BE: "Belgium",
  AT: "Austria",
  PT: "Portugal",
  SE: "Sweden",
  PL: "Poland",
};

const PRODUCT_NAMES: Record<string, string> = {
  polished_steel: "Polished Steel",
  enameled: "Enameled",
  burner_kit: "Burner Kit",
  accessories: "Accessories",
};

function toFiniteNumber(value: SqlRow[string] | undefined): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function describeScope(filters: readonly FilterPredicate[]): string {
  if (filters.length === 0) return "across all EU markets";

  const parts: string[] = [];
  for (const f of filters) {
    const vals = f.op === "in" ? f.values : [f.value];
    if (f.field === "market") {
      const names = vals.map((v) => MARKET_NAMES[v] ?? v);
      parts.push(`in ${names.join(" & ")}`);
    } else if (f.field === "device") {
      parts.push(`on ${vals.join(" & ")}`);
    } else if (f.field === "product_line") {
      const names = vals.map((v) => PRODUCT_NAMES[v] ?? v);
      parts.push(`for ${names.join(" & ")}`);
    }
  }
  return parts.join(" ");
}

function unitForScalar(ast: QueryAST): ClaimUnit {
  if (ast.comparisonWindow) return "relative_delta";
  if (RATIO_METRICS.has(ast.metric)) return "ratio";
  if (ast.metric === "revenue_eur") return "eur";
  return "count";
}

function formatProseValue(value: number, unit: ClaimUnit): string {
  switch (unit) {
    case "ratio":
      return `${(value * 100).toFixed(1)}%`;
    case "relative_delta":
      return `${Math.abs(value * 100).toFixed(1)}%`;
    case "absolute_delta":
      return `${Math.abs(value * 100).toFixed(1)} pp`;
    case "eur":
      return `€${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case "count":
      return Math.round(value).toLocaleString("en-US");
  }
}

function formatEndpointValue(value: number, metric: MetricName): string {
  if (RATIO_METRICS.has(metric)) return `${(value * 100).toFixed(1)}%`;
  if (metric === "revenue_eur") {
    return `€${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return Math.round(value).toLocaleString("en-US");
}

function buildProse(
  ast: QueryAST,
  value: number,
  unit: ClaimUnit,
  endpoints?: { readonly baseline: number; readonly current: number },
): string {
  const metricTitle = METRIC_TITLES[ast.metric];
  const scope = describeScope(ast.filters);
  const formatted = formatProseValue(value, unit);

  if (ast.comparisonWindow) {
    const priorDays = windowLengthDays(ast.comparisonWindow);
    const verb = value < -0.0005 ? "fell" : value > 0.0005 ? "rose" : "stayed flat";
    if (endpoints) {
      const fromStr = formatEndpointValue(endpoints.baseline, ast.metric);
      const toStr = formatEndpointValue(endpoints.current, ast.metric);
      const signedDelta = value < 0 ? `−${formatted}` : value > 0 ? `+${formatted}` : formatted;
      return `${metricTitle} ${scope} ${verb} from ${fromStr} to ${toStr} (${signedDelta}) vs the previous ${priorDays} days (${ast.window.start} to ${ast.window.end}).`;
    }
    return `${metricTitle} ${scope} ${verb} ${formatted} vs the previous ${priorDays} days (${ast.window.start} to ${ast.window.end}).`;
  }

  const verb = unit === "count" ? "reached" : "was";
  return `${metricTitle} ${scope} ${verb} ${formatted} from ${ast.window.start} to ${ast.window.end}.`;
}

/**
 * Builds a validated StructuredClaim from a scalar QueryAST and its DuckDB result.
 * Returns null for grouped queries (`groupBy.length > 0`) or empty results.
 */
export function buildClaimFromResult(
  rawAst: QueryASTInput,
  result: QueryExecutionResult,
): StructuredClaim | null {
  const ast = QueryASTSchema.parse(rawAst);
  if (ast.groupBy.length > 0) return null;

  const firstRow = result.rows[0];
  if (!firstRow) return null;

  const unit = unitForScalar(ast);
  const col = ast.comparisonWindow ? "delta_rel" : "value";
  const claimedValue = toFiniteNumber(firstRow[col]);
  if (claimedValue === null) return null;

  const baseline = ast.comparisonWindow ? toFiniteNumber(firstRow["baseline_value"]) : null;
  const current = ast.comparisonWindow ? toFiniteNumber(firstRow["current_value"]) : null;
  const endpoints = baseline !== null && current !== null ? { baseline, current } : undefined;

  const scope = describeScope(ast.filters);
  const title = `${METRIC_TITLES[ast.metric]} ${scope}`;
  const prose = buildProse(ast, claimedValue, unit, endpoints);

  return StructuredClaimSchema.parse({
    id: `claim_${ast.metric}_${ast.window.start}_${ast.window.end}`,
    title,
    ast,
    claimedValue,
    unit,
    prose,
  });
}
