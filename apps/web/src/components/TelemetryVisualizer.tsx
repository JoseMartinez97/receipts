import {
  F1_DRIVER_NAMES,
  type GroupByDimension,
  PACE_METRICS,
  type QueryAST,
  type QueryExecutionResult,
  type SimpsonFinding,
  type StructuredClaim,
  type VerificationResult,
} from "@receipts/engine";
import { formatMetricValue, METRIC_LABELS, toFiniteNumber } from "../format.js";

interface TelemetryVisualizerProps {
  readonly ast: QueryAST;
  readonly result: QueryExecutionResult | null;
  readonly claim: StructuredClaim;
  readonly verification: VerificationResult;
  readonly simpsonFindings?: readonly SimpsonFinding[];
  readonly onBreakDownBy?: (dimension: GroupByDimension) => void;
}

function getEntityLabel(
  filters: QueryAST["filters"] | undefined,
  fallback: string,
): { code: string; name: string } {
  const driver = filters?.find((f) => f.field === "driver_code");
  if (driver && driver.op === "eq") {
    return {
      code: driver.value,
      name: F1_DRIVER_NAMES[driver.value] ?? driver.value,
    };
  }
  const team = filters?.find((f) => f.field === "team_name");
  if (team && team.op === "eq") {
    return { code: team.value.slice(0, 3).toUpperCase(), name: team.value };
  }
  return { code: fallback.slice(0, 3).toUpperCase(), name: fallback };
}

function formatClaimUnitValue(value: number, unit: StructuredClaim["unit"]): string {
  switch (unit) {
    case "seconds":
      return `${value.toFixed(3)}s`;
    case "points":
      return `${Number.isInteger(value) ? String(value) : value.toFixed(1)} pts`;
    case "points_per_round":
      return `${value.toFixed(2)} pts/rd`;
    case "relative_delta": {
      const pct = value * 100;
      return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
    }
    case "absolute_delta":
      return `${value > 0 ? "+" : ""}${value.toFixed(3)}s`;
    case "count":
      return Math.round(value).toLocaleString("en-US");
  }
}

export function TelemetryVisualizer({
  ast,
  result,
  claim,
  verification,
  simpsonFindings = [],
  onBreakDownBy,
}: TelemetryVisualizerProps) {
  const firstRow = result?.rows[0];
  const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);
  const isLowerBetter = PACE_METRICS.has(ast.metric);
  const primaryFinding = simpsonFindings[0] ?? null;

  const currentVal = firstRow
    ? toFiniteNumber(isComparison ? firstRow["current_value"] : firstRow["value"])
    : null;
  const baselineVal = firstRow && isComparison ? toFiniteNumber(firstRow["baseline_value"]) : null;
  const currentSample = firstRow
    ? toFiniteNumber(isComparison ? firstRow["current_sample"] : firstRow["sample_count"])
    : null;
  const baselineSample =
    firstRow && isComparison ? toFiniteNumber(firstRow["baseline_sample"]) : null;

  const currentEntity = getEntityLabel(
    ast.filters,
    ast.window.kind === "rounds" ? `${ast.window.season}` : "Current",
  );
  const baselineEntity = ast.comparisonFilters
    ? getEntityLabel(ast.comparisonFilters, "Baseline")
    : {
        code: ast.comparisonWindow ? String(ast.comparisonWindow.season) : "BASE",
        name: ast.comparisonWindow ? `${ast.comparisonWindow.season} Season` : "Baseline",
      };

  // 1. Simpson's Paradox Visual Reversal Chart
  if (primaryFinding) {
    const maxAbs = Math.max(
      Math.abs(primaryFinding.aggregateDeltaAbs),
      ...primaryFinding.subgroups.map((s) => Math.abs(s.deltaAbs)),
      0.01,
    );
    const aggPct = Math.min(100, (Math.abs(primaryFinding.aggregateDeltaAbs) / maxAbs) * 100);
    const aggFaster = isLowerBetter
      ? primaryFinding.aggregateDeltaAbs < 0
      : primaryFinding.aggregateDeltaAbs > 0;

    return (
      <section
        className="telemetry-card"
        aria-label="Simpson's paradox compound telemetry breakdown"
        data-testid="telemetry-visualizer"
      >
        <div className="telemetry-card-head">
          <div>
            <p className="telemetry-kicker">LIVE TELEMETRY DELTA · SIMPSON REVERSAL</p>
            <h2 className="telemetry-heading">
              {currentEntity.code} vs {baselineEntity.code} · {primaryFinding.dimension} split
            </h2>
          </div>
          <span className="telemetry-pill telemetry-pill--warn">MIX REVERSAL</span>
        </div>

        <div className="diverging-chart tabular">
          <div className="diverging-legend">
            <span className="diverging-legend--left">← {currentEntity.code} FASTER</span>
            <span className="diverging-legend--zero">0.000s</span>
            <span className="diverging-legend--right">{baselineEntity.code} FASTER →</span>
          </div>

          <div className="diverging-row diverging-row--agg">
            <div className="diverging-label">
              <span className="diverging-name">ALL LAPS (AGGREGATE)</span>
              <span className="diverging-sub">
                {currentSample !== null && baselineSample !== null
                  ? `${currentSample} vs ${baselineSample} laps`
                  : "Weighted overall"}
              </span>
            </div>
            <div className="diverging-track" aria-hidden="true">
              <div className="diverging-axis" />
              <div
                className={`diverging-bar ${aggFaster ? "diverging-bar--left diverging-bar--green" : "diverging-bar--right diverging-bar--amber"}`}
                style={{ width: `${Math.max(12, aggPct * 0.48)}%` }}
              />
            </div>
            <div
              className={`diverging-val ${aggFaster ? "delta-text--up" : "diverging-val--warn"}`}
            >
              {primaryFinding.aggregateDeltaAbs > 0 ? "+" : ""}
              {primaryFinding.aggregateDeltaAbs.toFixed(3)}s
            </div>
          </div>

          <div className="diverging-divider" aria-hidden="true" />

          {primaryFinding.subgroups.map((sg, idx) => {
            const pct = Math.min(100, (Math.abs(sg.deltaAbs) / maxAbs) * 100);
            const faster = isLowerBetter ? sg.deltaAbs < 0 : sg.deltaAbs > 0;
            const slug = sg.segment.toLowerCase();
            return (
              <div
                key={sg.segment}
                className="diverging-row"
                style={{ animationDelay: `${(idx + 1) * 70}ms` }}
              >
                <div className="diverging-label">
                  <span className="compound-badge">
                    {primaryFinding.dimension === "compound" && (
                      <span className={`compound-ring compound-ring--${slug}`} aria-hidden="true" />
                    )}
                    <span>{sg.segment}</span>
                  </span>
                  {sg.currentSample !== undefined && sg.baselineSample !== undefined && (
                    <span className="diverging-sub">
                      {currentEntity.code} {sg.currentSample}L · {baselineEntity.code}{" "}
                      {sg.baselineSample}L
                    </span>
                  )}
                </div>
                <div className="diverging-track" aria-hidden="true">
                  <div className="diverging-axis" />
                  <div
                    className={`diverging-bar ${faster ? "diverging-bar--left diverging-bar--green" : "diverging-bar--right diverging-bar--red"}`}
                    style={{ width: `${Math.max(12, pct * 0.48)}%` }}
                  />
                </div>
                <div className={`diverging-val ${faster ? "delta-text--up" : "delta-text--down"}`}>
                  {sg.deltaAbs > 0 ? "+" : ""}
                  {sg.deltaAbs.toFixed(3)}s
                </div>
              </div>
            );
          })}
        </div>

        <div className="telemetry-card-foot">
          <p className="telemetry-caption">
            <strong>Why the headline flips:</strong> {currentEntity.code} beat {baselineEntity.code}{" "}
            on every shared {primaryFinding.dimension}, but ran a heavier share of slower laps.
          </p>
          {onBreakDownBy && (
            <button
              type="button"
              className="btn"
              onClick={() => onBreakDownBy(primaryFinding.dimension as GroupByDimension)}
            >
              Open {primaryFinding.dimension} table →
            </button>
          )}
        </div>
      </section>
    );
  }

  // 2. Rejected Claim Distortion Meter (Claimed vs Audited Truth)
  if (verification.correctedValue !== undefined) {
    const claimed = claim.claimedValue;
    const corrected = verification.correctedValue;
    const maxVal = Math.max(Math.abs(claimed), Math.abs(corrected), 0.001);
    const claimedPct = Math.max(18, (Math.abs(claimed) / maxVal) * 100);
    const correctedPct = Math.max(18, (Math.abs(corrected) / maxVal) * 100);
    const gap = claimed - corrected;

    return (
      <section
        className="telemetry-card telemetry-card--rejected"
        aria-label="Claimed vs audited telemetry comparison"
        data-testid="telemetry-visualizer"
      >
        <div className="telemetry-card-head">
          <div>
            <p className="telemetry-kicker">STEWARDS AUDIT · DISTORTION DELTA</p>
            <h2 className="telemetry-heading">Claimed Figure vs DuckDB Truth</h2>
          </div>
          <span className="telemetry-pill telemetry-pill--err">REJECTED</span>
        </div>

        <div className="h2h-bars tabular">
          <div className="h2h-row">
            <div className="h2h-meta">
              <span className="h2h-name">CLAIMED FIGURE</span>
              <span className="delta-text--down">{formatClaimUnitValue(claimed, claim.unit)}</span>
            </div>
            <div className="h2h-track" aria-hidden="true">
              <div className="h2h-fill h2h-fill--red" style={{ width: `${claimedPct}%` }} />
            </div>
          </div>

          <div className="h2h-row">
            <div className="h2h-meta">
              <span className="h2h-name">AUDITED TRUTH</span>
              <span className="delta-text--up">{formatClaimUnitValue(corrected, claim.unit)}</span>
            </div>
            <div className="h2h-track" aria-hidden="true">
              <div className="h2h-fill h2h-fill--green" style={{ width: `${correctedPct}%` }} />
            </div>
          </div>
        </div>

        <div className="telemetry-metrics-grid tabular">
          <div className="telemetry-stat">
            <span className="telemetry-stat-label">ERROR MAGNITUDE</span>
            <span className="telemetry-stat-val delta-text--down">
              {gap > 0 ? "+" : ""}
              {formatClaimUnitValue(gap, claim.unit)}
            </span>
          </div>
          <div className="telemetry-stat">
            <span className="telemetry-stat-label">ENGINE LATENCY</span>
            <span className="telemetry-stat-val">
              {result ? `${result.durationMs.toFixed(1)} ms` : "—"}
            </span>
          </div>
        </div>
      </section>
    );
  }

  // 3. Head-to-Head Comparison Telemetry
  if (isComparison && currentVal !== null && baselineVal !== null) {
    const maxVal = Math.max(Math.abs(currentVal), Math.abs(baselineVal), 0.001);
    const minVal = Math.min(Math.abs(currentVal), Math.abs(baselineVal));
    // Zoom scale slightly on close lap times so small gaps remain legible
    const zoomFloor = isLowerBetter ? minVal * 0.94 : 0;
    const span = Math.max(maxVal - zoomFloor, 0.001);
    const curPct = Math.max(22, ((currentVal - zoomFloor) / span) * 100);
    const basePct = Math.max(22, ((baselineVal - zoomFloor) / span) * 100);
    const currentWins = isLowerBetter ? currentVal < baselineVal : currentVal > baselineVal;

    return (
      <section
        className="telemetry-card"
        aria-label="Head-to-head telemetry comparison"
        data-testid="telemetry-visualizer"
      >
        <div className="telemetry-card-head">
          <div>
            <p className="telemetry-kicker">HEAD-TO-HEAD TELEMETRY · {METRIC_LABELS[ast.metric]}</p>
            <h2 className="telemetry-heading">
              {currentEntity.name} vs {baselineEntity.name}
            </h2>
          </div>
          <span className="telemetry-pill telemetry-pill--ok">LIVE WASM</span>
        </div>

        <div className="h2h-bars tabular">
          <div className="h2h-row">
            <div className="h2h-meta">
              <span className="h2h-name">
                {currentEntity.code} · {currentEntity.name}
                {currentSample !== null ? ` (${currentSample.toLocaleString("en-US")})` : ""}
              </span>
              <span className={currentWins ? "delta-text--up" : ""}>
                {formatMetricValue(currentVal, ast.metric)}
              </span>
            </div>
            <div className="h2h-track" aria-hidden="true">
              <div
                className={`h2h-fill ${currentWins ? "h2h-fill--green" : "h2h-fill--slate"}`}
                style={{ width: `${curPct}%` }}
              />
            </div>
          </div>

          <div className="h2h-row">
            <div className="h2h-meta">
              <span className="h2h-name">
                {baselineEntity.code} · {baselineEntity.name}
                {baselineSample !== null ? ` (${baselineSample.toLocaleString("en-US")})` : ""}
              </span>
              <span className={!currentWins ? "delta-text--up" : ""}>
                {formatMetricValue(baselineVal, ast.metric)}
              </span>
            </div>
            <div className="h2h-track" aria-hidden="true">
              <div
                className={`h2h-fill ${!currentWins ? "h2h-fill--green" : "h2h-fill--slate"}`}
                style={{ width: `${basePct}%` }}
              />
            </div>
          </div>
        </div>
      </section>
    );
  }

  // 4. Solo Telemetry Audit Summary
  return (
    <section
      className="telemetry-card"
      aria-label="Live telemetry audit summary"
      data-testid="telemetry-visualizer"
    >
      <div className="telemetry-card-head">
        <div>
          <p className="telemetry-kicker">LOCAL DUCKDB-WASM · TELEMETRY PROVENANCE</p>
          <h2 className="telemetry-heading">{METRIC_LABELS[ast.metric]}</h2>
        </div>
        <span
          className={`telemetry-pill ${verification.status === "rejected" ? "telemetry-pill--err" : verification.status === "inconclusive" ? "telemetry-pill--warn" : "telemetry-pill--ok"}`}
        >
          {verification.status === "rejected"
            ? "FLAGGED"
            : verification.status === "inconclusive"
              ? "INCONCLUSIVE"
              : "CLEAN"}
        </span>
      </div>

      <div className="telemetry-metrics-grid tabular">
        <div className="telemetry-stat">
          <span className="telemetry-stat-label">SAMPLE SIZE</span>
          <span className="telemetry-stat-val">
            {currentSample !== null ? currentSample.toLocaleString("en-US") : "—"}
          </span>
        </div>
        <div className="telemetry-stat">
          <span className="telemetry-stat-label">QUERY LATENCY</span>
          <span className="telemetry-stat-val">
            {result ? `${result.durationMs.toFixed(1)} ms` : "—"}
          </span>
        </div>
        <div className="telemetry-stat">
          <span className="telemetry-stat-label">METHODOLOGY</span>
          <span className="telemetry-stat-val">{ast.method.replaceAll("_", " ")}</span>
        </div>
      </div>
    </section>
  );
}
