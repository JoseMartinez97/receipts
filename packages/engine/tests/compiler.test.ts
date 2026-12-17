import { describe, expect, it } from "vitest";
import { compileAstToSql, compileSourceRowsSql, QueryASTSchema } from "../src/index.js";

describe("F1 QueryAST validation and SQL compiler", () => {
  it("enforces discriminated methods per metric", () => {
    expect(() =>
      QueryASTSchema.parse({
        metric: "points_total",
        method: "avg_of_race_means",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      }),
    ).toThrow();

    expect(() =>
      QueryASTSchema.parse({
        metric: "avg_lap_time",
        method: "sum",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      }),
    ).toThrow();
  });

  it("rejects stint windows on non-lap metrics and compound filters on results metrics", () => {
    expect(() =>
      QueryASTSchema.parse({
        metric: "points_total",
        method: "sum",
        window: { kind: "stint", season: 2025, round: 8, stintNumber: 1 },
      }),
    ).toThrow();

    expect(() =>
      QueryASTSchema.parse({
        metric: "gp_wins",
        method: "count",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
        filters: [{ field: "compound", op: "eq", value: "SOFT" }],
      }),
    ).toThrow();
  });

  it("rejects grouping by round_number across different comparison windows", () => {
    expect(() =>
      QueryASTSchema.parse({
        metric: "points_total",
        method: "sum",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 12 },
        comparisonWindow: { kind: "rounds", season: 2024, fromRound: 1, toRound: 12 },
        groupBy: ["round_number"],
      }),
    ).toThrow(/round_number/);
  });

  it("compiles avg_of_race_means as per-session CTE and entity comparisons cleanly", () => {
    const avgOfMeans = compileAstToSql({
      metric: "avg_lap_time",
      method: "avg_of_race_means",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
    });
    expect(avgOfMeans.table).toBe("laps");
    expect(avgOfMeans.sql).toContain("GROUP BY session_key");
    expect(avgOfMeans.sql).toContain("AVG(race_mean)::DOUBLE AS value");

    const entityCmp = compileAstToSql({
      metric: "avg_lap_time",
      method: "weighted",
      window: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
      filters: [{ field: "driver_code", op: "eq", value: "LAW" }],
      comparisonFilters: [{ field: "driver_code", op: "eq", value: "TSU" }],
      groupBy: ["compound"],
    });
    expect(entityCmp.isComparison).toBe(true);
    expect(entityCmp.sql).toContain("FULL OUTER JOIN current_agg c ON b.compound = c.compound");
  });

  it("compiles bounded inspector source rows SQL", () => {
    const sql = compileSourceRowsSql(
      {
        metric: "avg_pit_lane_time",
        method: "weighted",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
        filters: [{ field: "team_name", op: "eq", value: "McLaren" }],
      },
      15,
    );
    expect(sql).toContain("FROM pit_stops");
    expect(sql).toContain("LIMIT 15");
  });
});
