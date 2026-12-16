import type {
  GroupByDimension,
  QueryAST,
  QueryExecutionResult,
  StructuredClaim,
  VerificationIssue,
  VerificationResult,
} from "@receipts/engine";
import {
  formatAbsoluteDelta,
  formatMetricValue,
  formatRelativeDelta,
  getResultStatusLabel,
  MARKET_LABELS,
  METRIC_LABELS,
  PRODUCT_LABELS,
  toFiniteNumber,
} from "../format.js";
import { Receipt } from "./Receipt.js";

interface ResultsViewProps {
  readonly ast: QueryAST;
  readonly result: QueryExecutionResult | null;
  readonly claim: StructuredClaim | null;
  readonly verification: VerificationResult | null;
  readonly issues: readonly VerificationIssue[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onBreakDownBy: (dimension: GroupByDimension) => void;
  readonly receiptActionSlot?: React.ReactNode;
}

function formatDimensionCell(dimension: GroupByDimension, raw: string): string {
  if (dimension === "market") return MARKET_LABELS[raw] ?? raw;
  if (dimension === "product_line") return PRODUCT_LABELS[raw] ?? raw;
  return raw;
}

export function ResultsView({
  ast,
  result,
  claim,
  verification,
  issues,
  loading,
  error,
  onBreakDownBy,
  receiptActionSlot,
}: ResultsViewProps) {
  const groupDim = ast.groupBy[0];
  const isComparison = Boolean(ast.comparisonWindow);

  if (error) {
    return (
      <section className="card" aria-live="polite">
        <div className="banner banner--error" role="alert">
          <div>
            <p className="banner-title">QUERY EXECUTION ERROR</p>
            <p className="banner-body">{error}</p>
          </div>
        </div>
      </section>
    );
  }

  if (loading || !result) {
    return (
      <section className="card" aria-busy="true">
        <p className="card-label">Running query in local DuckDB-WASM…</p>
      </section>
    );
  }

  const firstRow = result.rows[0];

  // Scalar query -> thermal Receipt
  if (!groupDim && claim && verification && firstRow) {
    const currentHeadline = isComparison
      ? formatMetricValue(toFiniteNumber(firstRow["current_value"]), ast.metric)
      : undefined;

    return (
      <section aria-label="Verified receipt" className="receipt-stage">
        <Receipt
          claim={claim}
          verification={verification}
          {...(currentHeadline ? { currentHeadline } : {})}
          durationMs={result.durationMs}
          onBreakDownBy={onBreakDownBy}
          actionSlot={receiptActionSlot}
        />
      </section>
    );
  }

  const statusLabel = getResultStatusLabel(issues);

  return (
    <section className="card" aria-label="Query results">
      <p className="card-label" data-testid="result-status-heading">
        {statusLabel} · {METRIC_LABELS[ast.metric]} · {result.durationMs.toFixed(1)} ms
      </p>

      {groupDim ? (
        <div className="table-wrap">
          <table className="data-table">
            <caption>
              Breakdown by {groupDim.replaceAll("_", " ")} ({result.rowCount} rows)
            </caption>
            <thead>
              <tr>
                <th scope="col">{groupDim.replaceAll("_", " ")}</th>
                {isComparison && (
                  <th scope="col" className="num">
                    Baseline
                  </th>
                )}
                <th scope="col" className="num">
                  {isComparison ? "Current" : "Value"}
                </th>
                {isComparison && (
                  <th scope="col" className="num">
                    Delta (rel)
                  </th>
                )}
                {isComparison && (
                  <th scope="col" className="num">
                    Delta (abs)
                  </th>
                )}
                <th scope="col" className="num">
                  Sessions
                </th>
              </tr>
            </thead>
            <tbody className="tabular">
              {result.rows.map((row, idx) => {
                const dimVal = String(row[groupDim] ?? `row-${idx}`);
                const deltaRel = toFiniteNumber(row["delta_rel"]);
                const deltaAbs = toFiniteNumber(row["delta_abs"]);
                const deltaClass =
                  deltaRel === null ? "" : deltaRel < 0 ? "delta-text--down" : "delta-text--up";

                return (
                  <tr key={dimVal}>
                    <td>{formatDimensionCell(groupDim, dimVal)}</td>
                    {isComparison && (
                      <td className="num">
                        {formatMetricValue(toFiniteNumber(row["baseline_value"]), ast.metric)}
                      </td>
                    )}
                    <td className="num">
                      <strong>
                        {formatMetricValue(
                          toFiniteNumber(isComparison ? row["current_value"] : row["value"]),
                          ast.metric,
                        )}
                      </strong>
                    </td>
                    {isComparison && (
                      <td className={`num ${deltaClass}`}>{formatRelativeDelta(deltaRel)}</td>
                    )}
                    {isComparison && (
                      <td className={`num ${deltaClass}`}>
                        {formatAbsoluteDelta(deltaAbs, ast.metric)}
                      </td>
                    )}
                    <td className="num">
                      {new Intl.NumberFormat("en-US").format(
                        toFiniteNumber(isComparison ? row["current_sessions"] : row["sessions"]) ??
                          0,
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="banner-body">No rows matched the current filters.</p>
      )}

      {issues.map((issue) => (
        <div
          key={`${issue.code}-${issue.message}`}
          className={`banner ${issue.severity === "error" ? "banner--error" : "banner--warning"}`}
          role={issue.severity === "error" ? "alert" : "status"}
          style={{ marginTop: 14 }}
        >
          <div>
            <p className="banner-title">
              L{issue.layer} · {issue.code} ({issue.severity.toUpperCase()})
            </p>
            <p className="banner-body">{issue.message}</p>
          </div>
        </div>
      ))}
    </section>
  );
}
