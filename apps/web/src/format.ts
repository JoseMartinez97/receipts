import {
  F1_DRIVER_NAMES,
  type MetricName,
  PACE_METRICS,
  type VerificationIssue,
} from "@receipts/engine";

export type ResultStatusLabel = "Verified" | "Verified with caveats" | "Inconclusive" | "Rejected";

export function getResultStatusLabel(issues: readonly VerificationIssue[]): ResultStatusLabel {
  if (issues.some((i) => i.severity === "error")) return "Rejected";
  if (issues.some((i) => i.severity === "inconclusive")) return "Inconclusive";
  if (issues.length > 0) return "Verified with caveats";
  return "Verified";
}

export const METRIC_LABELS: Record<MetricName, string> = {
  avg_lap_time: "average green-flag lap time",
  avg_pit_lane_time: "average pit-lane time",
  points_total: "championship points",
  points_per_round: "points per round",
  gp_wins: "Grand Prix wins",
  gp_podiums: "Grand Prix podiums",
  clean_laps: "clean racing laps",
};

export function formatDriverLabel(code: string): string {
  const name = F1_DRIVER_NAMES[code];
  return name ? `${code} · ${name}` : code;
}

export function formatMetricValue(value: number | null, metric: MetricName): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (metric) {
    case "avg_lap_time":
    case "avg_pit_lane_time":
      return `${value.toFixed(3)}s`;
    case "points_total":
      return `${Number.isInteger(value) ? String(value) : value.toFixed(1)} pts`;
    case "points_per_round":
      return `${value.toFixed(2)} pts/rd`;
    case "gp_wins":
    case "gp_podiums":
    case "clean_laps":
      return new Intl.NumberFormat("en-US").format(Math.round(value));
  }
}

export function formatRelativeDelta(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const pct = value * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export function formatAbsoluteDelta(value: number | null, metric: MetricName): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  if (PACE_METRICS.has(metric)) return `${sign}${value.toFixed(3)}s`;
  if (metric === "points_total") return `${sign}${value.toFixed(1)} pts`;
  if (metric === "points_per_round") return `${sign}${value.toFixed(2)} pts/rd`;
  return `${sign}${new Intl.NumberFormat("en-US").format(Math.round(value))}`;
}

export function toFiniteNumber(value: string | number | boolean | null | undefined): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}
