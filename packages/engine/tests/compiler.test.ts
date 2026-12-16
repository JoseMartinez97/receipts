import { describe, expect, it } from "vitest";
import { compileAstToSql, DATASET_WINDOWS, QueryASTSchema } from "../src/index.js";

describe("compileAstToSql", () => {
  it("compiles a valid ratio_of_sums query with filters", () => {
    const compiled = compileAstToSql({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: DATASET_WINDOWS.current,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: [],
    });

    expect(compiled.isComparison).toBe(false);
    expect(compiled.sql).toContain("SUM(completed_order)::DOUBLE / NULLIF(COUNT(*), 0) AS value");
    expect(compiled.sql).toContain("market = 'DE'");
    expect(compiled.sql).toContain("event_date BETWEEN '2026-01-31' AND '2026-03-01'");
  });

  it("compiles period-over-period comparison with CTEs and delta_rel", () => {
    const compiled = compileAstToSql({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: DATASET_WINDOWS.current,
      comparisonWindow: DATASET_WINDOWS.baseline,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: ["device"],
    });

    expect(compiled.isComparison).toBe(true);
    expect(compiled.sql).toContain("WITH baseline_agg AS");
    expect(compiled.sql).toContain("FULL OUTER JOIN current_agg c ON b.device = c.device");
    expect(compiled.sql).toContain("delta_rel");
  });

  it("compiles avg_of_ratios into an explicit daily_rates subquery", () => {
    const compiled = compileAstToSql({
      metric: "checkout_conversion",
      method: "avg_of_ratios",
      window: DATASET_WINDOWS.current,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: [],
    });

    expect(compiled.sql).toContain("AVG(daily_value) AS value");
    expect(compiled.sql).toContain("GROUP BY event_date");
  });

  it("safely escapes single quotes in filter values and rejects invalid windows", () => {
    const compiled = compileAstToSql({
      metric: "sessions",
      method: "count",
      window: DATASET_WINDOWS.current,
      filters: [{ field: "market", op: "eq", value: "DE'; DROP TABLE checkout_sessions; --" }],
      groupBy: [],
    });

    expect(compiled.sql).toContain("market = 'DE''; DROP TABLE checkout_sessions; --'");

    expect(() =>
      compileAstToSql({
        metric: "sessions",
        method: "count",
        window: { start: "2026-03-01", end: "2026-01-01" },
        filters: [],
        groupBy: [],
      }),
    ).toThrow();
  });
});

describe("QueryASTSchema metric/method contract", () => {
  const base = { window: DATASET_WINDOWS.current };

  it.each([
    ["sessions", "ratio_of_sums"],
    ["revenue_eur", "ratio_of_sums"],
    ["orders", "avg_of_ratios"],
    ["checkout_conversion", "sum"],
  ])("rejects %s with %s", (metric, method) => {
    expect(() => QueryASTSchema.parse({ ...base, metric, method })).toThrow();
  });

  it("keeps avg_of_ratios legal for ratio metrics so the linter can catch it", () => {
    expect(() =>
      QueryASTSchema.parse({ ...base, metric: "checkout_conversion", method: "avg_of_ratios" }),
    ).not.toThrow();
  });

  it("rejects groupBy event_date combined with comparisonWindow", () => {
    expect(() =>
      compileAstToSql({
        metric: "checkout_conversion",
        method: "ratio_of_sums",
        window: DATASET_WINDOWS.current,
        comparisonWindow: DATASET_WINDOWS.baseline,
        filters: [{ field: "market", op: "eq", value: "DE" }],
        groupBy: ["event_date"],
      }),
    ).toThrow(/event_date/i);
  });
});
