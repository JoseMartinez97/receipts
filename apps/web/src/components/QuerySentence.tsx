import {
  DATASET_WINDOWS,
  DEVICES,
  type FilterField,
  type FilterPredicate,
  type GroupByDimension,
  MARKETS,
  type MetricName,
  PRODUCT_LINES,
  type QueryAST,
  QueryASTSchema,
  RATIO_METRICS,
} from "@receipts/engine";
import { MARKET_LABELS, METRIC_LABELS, PRODUCT_LABELS } from "../format.js";

interface QuerySentenceProps {
  readonly ast: QueryAST;
  readonly onChange: (next: QueryAST) => void;
}

function getFilterValue(filters: readonly FilterPredicate[], field: FilterField): string {
  const match = filters.find((f) => f.field === field);
  if (!match) return "ALL";
  return match.op === "in" ? match.values.join(",") : match.value;
}

function upsertFilter(
  filters: readonly FilterPredicate[],
  field: FilterField,
  value: string,
): FilterPredicate[] {
  const rest = filters.filter((f) => f.field !== field);
  if (value === "ALL") return rest;
  return [...rest, { field, op: "eq", value }];
}

function defaultMethodForMetric(metric: MetricName): QueryAST["method"] {
  if (RATIO_METRICS.has(metric)) return "ratio_of_sums";
  if (metric === "sessions") return "count";
  return "sum";
}

function rebuildAst(
  current: QueryAST,
  patch: {
    metric?: MetricName;
    method?: "ratio_of_sums" | "avg_of_ratios";
    filters?: FilterPredicate[];
    groupBy?: GroupByDimension[];
    compare?: boolean;
  },
): QueryAST {
  const metric = patch.metric ?? current.metric;
  const filters = patch.filters ?? current.filters;
  const groupBy = patch.groupBy ?? current.groupBy;
  const compare = patch.compare ?? Boolean(current.comparisonWindow);

  const shared = {
    window: current.window,
    ...(compare ? { comparisonWindow: DATASET_WINDOWS.baseline } : {}),
    filters,
    groupBy,
  };

  if (metric === "checkout_conversion" || metric === "shipping_rate" || metric === "payment_rate") {
    const method =
      patch.method ??
      (current.method === "avg_of_ratios" && patch.metric === undefined
        ? "avg_of_ratios"
        : "ratio_of_sums");
    return QueryASTSchema.parse({ metric, method, ...shared });
  }

  const method = defaultMethodForMetric(metric);
  if (metric === "sessions" && method === "count") {
    return QueryASTSchema.parse({ metric, method, ...shared });
  }
  return QueryASTSchema.parse({ metric, method: "sum", ...shared });
}

export function QuerySentence({ ast, onChange }: QuerySentenceProps) {
  const marketVal = getFilterValue(ast.filters, "market");
  const deviceVal = getFilterValue(ast.filters, "device");
  const productVal = getFilterValue(ast.filters, "product_line");
  const groupByVal = ast.groupBy[0] ?? "NONE";
  const isRatio = RATIO_METRICS.has(ast.metric);
  const isComparing = Boolean(ast.comparisonWindow);

  return (
    <section className="card" aria-label="Editable query sentence">
      <p className="card-label">Editable Query Sentence</p>
      <div className="sentence">
        <span className="sentence-text">Show</span>
        <select
          aria-label="Metric"
          className="sentence-select"
          value={ast.metric}
          onChange={(e) => onChange(rebuildAst(ast, { metric: e.target.value as MetricName }))}
        >
          {(Object.keys(METRIC_LABELS) as MetricName[]).map((m) => (
            <option key={m} value={m}>
              {METRIC_LABELS[m]}
            </option>
          ))}
        </select>

        {isRatio && (
          <>
            <span className="sentence-text">using</span>
            <select
              aria-label="Aggregation method"
              className="sentence-select"
              value={ast.method}
              onChange={(e) =>
                onChange(
                  rebuildAst(ast, {
                    method: e.target.value as "ratio_of_sums" | "avg_of_ratios",
                  }),
                )
              }
            >
              <option value="ratio_of_sums">ratio of sums (SUM/COUNT)</option>
              <option value="avg_of_ratios">avg of daily ratios (anti-pattern)</option>
            </select>
          </>
        )}

        <span className="sentence-text">for</span>
        <select
          aria-label="Market"
          className="sentence-select"
          value={marketVal}
          onChange={(e) =>
            onChange(
              rebuildAst(ast, { filters: upsertFilter(ast.filters, "market", e.target.value) }),
            )
          }
        >
          <option value="ALL">all 10 EU markets</option>
          {MARKETS.map((m) => (
            <option key={m} value={m}>
              {MARKET_LABELS[m] ?? m}
            </option>
          ))}
        </select>

        <span className="sentence-text">on</span>
        <select
          aria-label="Device"
          className="sentence-select"
          value={deviceVal}
          onChange={(e) =>
            onChange(
              rebuildAst(ast, { filters: upsertFilter(ast.filters, "device", e.target.value) }),
            )
          }
        >
          <option value="ALL">all devices</option>
          {DEVICES.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <span className="sentence-text">across</span>
        <select
          aria-label="Product line"
          className="sentence-select"
          value={productVal}
          onChange={(e) =>
            onChange(
              rebuildAst(ast, {
                filters: upsertFilter(ast.filters, "product_line", e.target.value),
              }),
            )
          }
        >
          <option value="ALL">all product lines</option>
          {PRODUCT_LINES.map((p) => (
            <option key={p} value={p}>
              {PRODUCT_LABELS[p] ?? p}
            </option>
          ))}
        </select>

        <span className="sentence-text">grouped by</span>
        <select
          aria-label="Group by dimension"
          className="sentence-select"
          value={groupByVal}
          onChange={(e) => {
            const val = e.target.value;
            onChange(
              rebuildAst(ast, {
                groupBy: val === "NONE" ? [] : [val as GroupByDimension],
              }),
            );
          }}
        >
          <option value="NONE">none (scalar)</option>
          <option value="device">device</option>
          <option value="market">market</option>
          <option value="product_line">product line</option>
          <option value="event_date" disabled={isComparing}>
            day {isComparing ? "(turn off comparison first)" : ""}
          </option>
        </select>

        <label
          className="sentence-toggle"
          title={
            groupByVal === "event_date"
              ? "Period comparison cannot be combined with daily breakdown"
              : undefined
          }
        >
          <input
            type="checkbox"
            checked={isComparing}
            disabled={groupByVal === "event_date"}
            onChange={(e) => onChange(rebuildAst(ast, { compare: e.target.checked }))}
          />
          <span>vs previous 30d</span>
        </label>
      </div>
    </section>
  );
}
