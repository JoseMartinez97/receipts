import { DATASET_WINDOWS, lintAstMethodology } from "@receipts/engine";
import { describe, expect, it } from "vitest";
import {
  formatAbsoluteDelta,
  formatMetricValue,
  formatRelativeDelta,
  getResultStatusLabel,
} from "../src/format.js";

describe("@receipts/web formatters", () => {
  it("formats ratio, eur, and count metrics", () => {
    expect(formatMetricValue(0.286, "checkout_conversion")).toBe("28.6%");
    expect(formatMetricValue(12345.6, "revenue_eur")).toContain("12,346");
    expect(formatMetricValue(3142, "sessions")).toBe("3,142");
    expect(formatMetricValue(null, "checkout_conversion")).toBe("—");
  });

  it("formats signed relative and absolute deltas", () => {
    expect(formatRelativeDelta(-0.26)).toBe("-26.0%");
    expect(formatRelativeDelta(0.052)).toBe("+5.2%");
    expect(formatAbsoluteDelta(-0.101, "checkout_conversion")).toBe("-10.1 pp");
    expect(formatAbsoluteDelta(0.042, "checkout_conversion")).toBe("+4.2 pp");
  });

  it("derives result status heading from verification issues and never marks avg_of_ratios as Verified", () => {
    expect(getResultStatusLabel([])).toBe("Verified");

    expect(
      getResultStatusLabel([
        {
          layer: 2,
          code: "SIMPSON_PARADOX",
          severity: "warning",
          message: "By device: aggregate dropped while every segment rose.",
        },
      ]),
    ).toBe("Verified with caveats");

    const avgOfRatiosIssues = lintAstMethodology({
      metric: "checkout_conversion",
      method: "avg_of_ratios",
      window: DATASET_WINDOWS.current,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: [],
    });

    const label = getResultStatusLabel(avgOfRatiosIssues);
    expect(label).toBe("Rejected");
    expect(label).not.toContain("Verified");
  });
});
