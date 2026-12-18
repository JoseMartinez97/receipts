import {
  F1_DRIVER_NAMES,
  type GroupByDimension,
  type QueryAST,
  type QueryExecutionResult,
  type SimpsonFinding,
  type StructuredClaim,
  type VerificationIssue,
  type VerificationResult,
} from "@receipts/engine";
import {
  formatAbsoluteDelta,
  formatMetricValue,
  formatRelativeDelta,
  getResultStatusLabel,
  METRIC_LABELS,
  toFiniteNumber,
} from "../format.js";
import { Receipt } from "./Receipt.js";
import { TelemetryVisualizer } from "./TelemetryVisualizer.js";

interface ResultsViewProps {
  readonly ast: QueryAST;
  readonly result: QueryExecutionResult | null;
  readonly claim: StructuredClaim | null;
  readonly verification: VerificationResult | null;
  readonly simpsonFindings?: readonly SimpsonFinding[];
  readonly issues: readonly VerificationIssue[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onBreakDownBy: (dimension: GroupByDimension) => void;
  readonly receiptActionSlot?: React.ReactNode;
}

function renderDimensionCell(dimension: GroupByDimension, raw: string): React.ReactNode {
  if (dimension === "driver_code") {
    const full = F1_DRIVER_NAMES[raw];
    return full ? `${raw} · ${full}` : raw;
  }
  if (dimension === "round_number") return `Round ${raw}`;
  if (dimension === "compound") {
    const slug = raw.toLowerCase();
    return (
      <span className="compound-badge">
        <span className={`compound-ring compound-ring--${slug}`} aria-hidden="true" />
        <span>{raw}</span>
      </span>
    );
  }
  return raw;
}

export function ResultsView({
  ast,
  result,
  claim,
  verification,
  simpsonFindings = [],
  issues,
  loading,
  error,
  onBreakDownBy,
  receiptActionSlot,
}: ResultsViewProps) {
  const groupDim = ast.groupBy[0];
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);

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
        <TelemetryVisualizer
          ast={ast}
          result={result}
          claim={claim}
          verification={verification}
          simpsonFindings={simpsonFindings}
          onBreakDownBy={onBreakDownBy}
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

      {groupDim && result.rows.length > 0 ? (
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
                  Sample
                </th>
              </tr>
            </thead>
            <tbody className="tabular">
              {result.rows.map((row, idx) => {
                const dimVal = String(row[groupDim] ?? `row-${idx}`);
                const deltaRel = toFiniteNumber(row["delta_rel"]);
                const deltaAbs = toFiniteNumber(row["delta_abs"]);
                const deltaClass =
                  deltaRel === null ? "" : deltaRel < 0 ? "delta-text--up" : "delta-text--down";

                return (
                  <tr key={dimVal}>
                    <td>{renderDimensionCell(groupDim, dimVal)}</td>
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
                        toFiniteNumber(
                          isComparison ? row["current_sample"] : row["sample_count"],
                        ) ?? 0,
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
