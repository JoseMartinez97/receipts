import { describe, expect, it } from "vitest";
import {
  compileSourceRowsSql,
  DATASET_WINDOWS,
  DEFAULT_DEMO_QUESTION,
  deserializeQueryStateFromParams,
  parseNaturalLanguageToAst,
  serializeQueryStateToParams,
} from "../src/index.js";

describe("deterministic NL-to-AST parser", () => {
  it("parses the default Germany checkout conversion drop question", () => {
    const res = parseNaturalLanguageToAst(DEFAULT_DEMO_QUESTION);

    expect(res.ast.metric).toBe("checkout_conversion");
    expect(res.ast.method).toBe("ratio_of_sums");
    expect(res.ast.filters).toEqual([{ field: "market", op: "eq", value: "DE" }]);
    expect(res.ast.comparisonWindow).toEqual(DATASET_WINDOWS.baseline);
    expect(res.ast.groupBy).toEqual([]);
  });

  it("parses desktop vs mobile comparison as a device breakdown", () => {
    const res = parseNaturalLanguageToAst("Compare desktop vs mobile conversion in Germany");

    expect(res.ast.metric).toBe("checkout_conversion");
    expect(res.ast.filters).toEqual([{ field: "market", op: "eq", value: "DE" }]);
    expect(res.ast.groupBy).toEqual(["device"]);
    expect(res.ast.comparisonWindow).toEqual(DATASET_WINDOWS.baseline);
  });

  it("assigns valid methods per metric for revenue, orders, and sessions", () => {
    const rev = parseNaturalLanguageToAst("Revenue by market");
    expect(rev.ast.metric).toBe("revenue_eur");
    expect(rev.ast.method).toBe("sum");
    expect(rev.ast.groupBy).toEqual(["market"]);

    const ord = parseNaturalLanguageToAst("Orders for burner kit in ES and FR");
    expect(ord.ast.metric).toBe("orders");
    expect(ord.ast.method).toBe("sum");
    expect(ord.ast.filters).toEqual([
      { field: "market", op: "in", values: ["ES", "FR"] },
      { field: "product_line", op: "eq", value: "burner_kit" },
    ]);

    const sess = parseNaturalLanguageToAst("Daily sessions on mobile in Spain");
    expect(sess.ast.metric).toBe("sessions");
    expect(sess.ast.method).toBe("count");
    expect(sess.ast.groupBy).toEqual(["event_date"]);
    expect(sess.ast.filters).toEqual([
      { field: "market", op: "eq", value: "ES" },
      { field: "device", op: "eq", value: "mobile" },
    ]);
  });
});

describe("URL query state codec", () => {
  it("round-trips a QueryAST, surface mode, and question cleanly", () => {
    const ast = {
      metric: "checkout_conversion" as const,
      method: "ratio_of_sums" as const,
      window: DATASET_WINDOWS.current,
      comparisonWindow: DATASET_WINDOWS.baseline,
      filters: [{ field: "market" as const, op: "eq" as const, value: "DE" }],
      groupBy: ["device" as const],
    };

    const params = serializeQueryStateToParams(ast, {
      surface: "compact",
      question: "Why did DE drop?",
    });
    const decoded = deserializeQueryStateFromParams(params);

    expect(decoded).not.toBeNull();
    expect(decoded?.ast).toEqual(ast);
    expect(decoded?.surface).toBe("compact");
    expect(decoded?.question).toBe("Why did DE drop?");
  });

  it("returns null for invalid metric/method combinations in URL params", () => {
    const bad = new URLSearchParams("metric=sessions&method=ratio_of_sums");
    expect(deserializeQueryStateFromParams(bad)).toBeNull();
  });

  it("compiles a bounded source rows sample query", () => {
    const sql = compileSourceRowsSql(
      {
        metric: "checkout_conversion",
        method: "ratio_of_sums",
        window: DATASET_WINDOWS.current,
        filters: [{ field: "market", op: "eq", value: "DE" }],
      },
      15,
    );

    expect(sql).toContain("FROM checkout_sessions");
    expect(sql).toContain("market = 'DE'");
    expect(sql).toContain("LIMIT 15");
  });
});
