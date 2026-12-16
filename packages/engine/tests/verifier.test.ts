import { describe, expect, it } from "vitest";
import { DATASET_WINDOWS, detectSimpsonParadox, lintAstMethodology } from "../src/index.js";

describe("Layer-2 methodological AST verifier", () => {
  it("passes a clean ratio_of_sums comparison query", () => {
    const issues = lintAstMethodology({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: DATASET_WINDOWS.current,
      comparisonWindow: DATASET_WINDOWS.baseline,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: ["device"],
    });

    expect(issues).toEqual([]);
  });

  it("flags avg_of_ratios anti-pattern on ratio metrics", () => {
    const issues = lintAstMethodology({
      metric: "checkout_conversion",
      method: "avg_of_ratios",
      window: DATASET_WINDOWS.current,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: [],
    });

    expect(issues.map((i) => i.code)).toContain("AVG_OF_RATIOS");
  });

  it("flags incomparable and overlapping time windows", () => {
    const issues = lintAstMethodology({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: { start: "2026-02-23", end: "2026-03-01" }, // 7 days
      comparisonWindow: { start: "2026-02-01", end: "2026-02-25" }, // 25 days + overlaps
      filters: [],
      groupBy: [],
    });

    const codes = issues.map((i) => i.code);
    expect(codes).toContain("INCOMPARABLE_WINDOWS");
    expect(codes).toContain("OVERLAPPING_WINDOWS");
  });

  it("flags phantom / non-existent segments", () => {
    const issues = lintAstMethodology({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: DATASET_WINDOWS.current,
      filters: [
        { field: "market", op: "eq", value: "CH" },
        { field: "device", op: "eq", value: "smart_tv" },
      ],
      groupBy: [],
    });

    expect(issues.filter((i) => i.code === "PHANTOM_SEGMENT")).toHaveLength(2);
  });

  it("detects Simpson's Paradox only when aggregate and all subgroups oppose", () => {
    expect(
      detectSimpsonParadox(-0.08, [
        { segment: "desktop", deltaAbs: 0.02 },
        { segment: "mobile", deltaAbs: 0.02 },
      ])?.code,
    ).toBe("SIMPSON_PARADOX");

    expect(
      detectSimpsonParadox(-0.08, [
        { segment: "desktop", deltaAbs: -0.09 },
        { segment: "mobile", deltaAbs: -0.05 },
      ]),
    ).toBeNull();
  });
});
