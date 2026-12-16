import type {
  GroupByDimension,
  QueryAST,
  QueryExecutionResult,
  SimpsonFinding,
  VerificationIssue,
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

interface ResultsViewProps {
  readonly ast: QueryAST;
  readonly result: QueryExecutionResult | null;
  readonly issues: readonly VerificationIssue[];
  readonly simpsonFindings: readonly SimpsonFinding[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onBreakDownBy: (dimension: GroupByDimension) => void;
}

function formatDimensionCell(dimension: GroupByDimension, raw: string): string {
  if (dimension === "market") return MARKET_LABELS[raw] ?? raw;
  if (dimension === "product_line") return PRODUCT_LABELS[raw] ?? raw;
  return raw;
}

export function ResultsView({
  ast,
  result,
  issues,
  simpsonFindings,
  loading,
  error,
  onBreakDownBy,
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
  const statusLabel = getResultStatusLabel(issues);

  return (
    <section className="card" aria-label="Query results">
      <p className="card-label" data-testid="result-status-heading">
        {statusLabel} · {METRIC_LABELS[ast.metric]} · {result.durationMs.toFixed(1)} ms
      </p>

      {issues.map((issue) => {
        const finding =
          issue.code === "SIMPSON_PARADOX"
            ? simpsonFindings.find((f) => f.issue.message === issue.message)
            : undefined;
        return (
          <div
            key={`${issue.code}-${issue.message}`}
            className={`banner ${issue.severity === "error" ? "banner--error" : "banner--warning"}`}
            role={issue.severity === "error" ? "alert" : "status"}
            style={{ marginBottom: 14 }}
          >
            <div>
              <p className="banner-title">
                L{issue.layer} · {issue.code} ({issue.severity.toUpperCase()})
              </p>
              <p className="banner-body">{issue.message}</p>
            </div>
            {finding && !groupDim && (
              <button
                type="button"
                className="btn"
                onClick={() => onBreakDownBy(finding.dimension)}
              >
                Break down by {finding.dimension.replaceAll("_", " ")} →
              </button>
            )}
          </div>
        );
      })}

      {!groupDim && firstRow ? (
        <div>
          <div className="kpi-row">
            <span className="kpi-value tabular" data-testid="primary-kpi">
              {formatMetricValue(
                toFiniteNumber(isComparison ? firstRow["current_value"] : firstRow["value"]),
                ast.metric,
              )}
            </span>

            {isComparison &&
              (() => {
                const deltaRel = toFiniteNumber(firstRow["delta_rel"]);
                const deltaAbs = toFiniteNumber(firstRow["delta_abs"]);
                const isNegative = (deltaRel ?? 0) < 0;
                return (
                  <span
                    className={`delta-badge tabular ${isNegative ? "delta-badge--down" : "delta-badge--up"}`}
                    data-testid="primary-delta"
                  >
                    {formatRelativeDelta(deltaRel)} ({formatAbsoluteDelta(deltaAbs, ast.metric)})
                  </span>
                );
              })()}
          </div>

          <div className="kpi-meta tabular">
            <span>
              Window: {ast.window.start} → {ast.window.end}
            </span>
            {isComparison && ast.comparisonWindow && (
              <span>
                Baseline ({ast.comparisonWindow.start} → {ast.comparisonWindow.end}):{" "}
                <strong>
                  {formatMetricValue(toFiniteNumber(firstRow["baseline_value"]), ast.metric)}
                </strong>
              </span>
            )}
            <span>
              Sessions:{" "}
              <strong>
                {new Intl.NumberFormat("en-US").format(
                  toFiniteNumber(
                    isComparison ? firstRow["current_sessions"] : firstRow["sessions"],
                  ) ?? 0,
                )}
              </strong>
            </span>
          </div>
        </div>
      ) : groupDim ? (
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
    </section>
  );
}
