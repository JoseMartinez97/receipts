import { DEFAULT_F1_WINDOWS, lintAstMethodology, QueryASTSchema } from "@receipts/engine";
import { describe, expect, it } from "vitest";
import {
  formatAbsoluteDelta,
  formatMetricValue,
  formatRelativeDelta,
  getResultStatusLabel,
} from "../src/format.js";

describe("@receipts/web F1 formatters", () => {
  it("formats lap times, championship points, points per round, and counts", () => {
    expect(formatMetricValue(88.16, "avg_lap_time")).toBe("88.160s");
    expect(formatMetricValue(423, "points_total")).toBe("423 pts");
    expect(formatMetricValue(17.625, "points_per_round")).toBe("17.63 pts/rd");
    expect(formatMetricValue(66484, "clean_laps")).toBe("66,484");
    expect(formatMetricValue(null, "avg_lap_time")).toBe("—");
  });

  it("formats signed relative and absolute deltas", () => {
    expect(formatRelativeDelta(-0.353)).toBe("-35.3%");
    expect(formatRelativeDelta(0.052)).toBe("+5.2%");
    expect(formatAbsoluteDelta(-0.534, "avg_lap_time")).toBe("-0.534s");
    expect(formatAbsoluteDelta(0.126, "avg_lap_time")).toBe("+0.126s");
  });

  it("derives result status heading from verification issues and never marks avg_of_race_means as Verified", () => {
    expect(getResultStatusLabel([])).toBe("Verified");

    expect(
      getResultStatusLabel([
        {
          layer: 2,
          code: "SIMPSON_PARADOX",
          severity: "warning",
          message: "By compound: aggregate slowed while every subgroup was faster.",
        },
      ]),
    ).toBe("Verified with caveats");

    const ast = QueryASTSchema.parse({
      metric: "avg_lap_time",
      method: "avg_of_race_means",
      window: DEFAULT_F1_WINDOWS.season2025Full,
      filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
      groupBy: [],
    });

    const label = getResultStatusLabel(lintAstMethodology(ast));
    expect(label).toBe("Rejected");
    expect(label).not.toContain("Verified");
  });
});
