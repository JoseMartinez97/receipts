import type { MetricName, VerificationIssue } from "@receipts/engine";

export type ResultStatusLabel = "Verified" | "Verified with caveats" | "Rejected";

export function getResultStatusLabel(issues: readonly VerificationIssue[]): ResultStatusLabel {
  if (issues.some((i) => i.severity === "error")) return "Rejected";
  if (issues.length > 0) return "Verified with caveats";
  return "Verified";
}

export const METRIC_LABELS: Record<MetricName, string> = {
  checkout_conversion: "checkout conversion",
  shipping_rate: "shipping step rate",
  payment_rate: "payment step rate",
  revenue_eur: "revenue",
  orders: "completed orders",
  sessions: "checkout sessions",
};

export const MARKET_LABELS: Record<string, string> = {
  DE: "Germany (DE)",
  ES: "Spain (ES)",
  FR: "France (FR)",
  IT: "Italy (IT)",
  NL: "Netherlands (NL)",
  BE: "Belgium (BE)",
  AT: "Austria (AT)",
  PT: "Portugal (PT)",
  SE: "Sweden (SE)",
  PL: "Poland (PL)",
};

export const PRODUCT_LABELS: Record<string, string> = {
  polished_steel: "Polished Steel",
  enameled: "Enameled",
  burner_kit: "Burner Kit",
  accessories: "Accessories",
};

export function formatMetricValue(value: number | null, metric: MetricName): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (metric) {
    case "checkout_conversion":
    case "shipping_rate":
    case "payment_rate":
      return `${(value * 100).toFixed(1)}%`;
    case "revenue_eur":
      return new Intl.NumberFormat("en-IE", {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0,
      }).format(value);
    case "orders":
    case "sessions":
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
  switch (metric) {
    case "checkout_conversion":
    case "shipping_rate":
    case "payment_rate":
      return `${sign}${(value * 100).toFixed(1)} pp`;
    case "revenue_eur":
      return `${sign}${new Intl.NumberFormat("en-IE", {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0,
      }).format(value)}`;
    case "orders":
    case "sessions":
      return `${sign}${new Intl.NumberFormat("en-US").format(Math.round(value))}`;
  }
}

export function toFiniteNumber(value: string | number | boolean | null | undefined): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}
