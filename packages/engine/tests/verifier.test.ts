import { describe, expect, it } from "vitest";
import { detectSimpsonParadox, lintAstMethodology, QueryASTSchema } from "../src/index.js";

describe("Layer-2 F1 methodological linter", () => {
  it("flags avg_of_race_means, unequal rounds, overlapping windows, and phantom segments", () => {
    const avgAst = QueryASTSchema.parse({
      metric: "avg_lap_time",
      method: "avg_of_race_means",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
    });
    expect(lintAstMethodology(avgAst).map((i) => i.code)).toContain("AVG_OF_RATIOS");

    const unequalAst = QueryASTSchema.parse({
      metric: "points_total",
      method: "sum",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 12 },
      comparisonWindow: { kind: "rounds", season: 2024, fromRound: 1, toRound: 24 },
    });
    expect(lintAstMethodology(unequalAst).map((i) => i.code)).toContain("INCOMPARABLE_WINDOWS");

    const overlapAst = QueryASTSchema.parse({
      metric: "points_total",
      method: "sum",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 10 },
      comparisonWindow: { kind: "rounds", season: 2025, fromRound: 5, toRound: 14 },
    });
    expect(lintAstMethodology(overlapAst).map((i) => i.code)).toContain("OVERLAPPING_WINDOWS");

    const phantomAst = QueryASTSchema.parse({
      metric: "avg_lap_time",
      method: "weighted",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code", op: "eq", value: "SEN" }],
    });
    expect(lintAstMethodology(phantomAst).map((i) => i.code)).toContain("PHANTOM_SEGMENT");
  });

  it("allows entity comparisons within the exact same round without OVERLAPPING_WINDOWS", () => {
    const teammateAst = QueryASTSchema.parse({
      metric: "avg_lap_time",
      method: "weighted",
      window: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
      comparisonWindow: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
      filters: [{ field: "driver_code", op: "eq", value: "LAW" }],
      comparisonFilters: [{ field: "driver_code", op: "eq", value: "TSU" }],
    });
    expect(lintAstMethodology(teammateAst)).toEqual([]);
  });

  it("detects Simpson's paradox only when every subgroup delta has opposite sign", () => {
    expect(
      detectSimpsonParadox(0.126, [
        { segment: "SOFT", deltaAbs: -1.091 },
        { segment: "INTERMEDIATE", deltaAbs: -0.534 },
      ])?.code,
    ).toBe("SIMPSON_PARADOX");

    expect(
      detectSimpsonParadox(0.126, [
        { segment: "SOFT", deltaAbs: -1.091 },
        { segment: "INTERMEDIATE", deltaAbs: 0.2 },
      ]),
    ).toBeNull();
  });
});
