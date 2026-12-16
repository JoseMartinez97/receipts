import { describe, expect, it } from "vitest";
import {
  compileAstToSql,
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
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.ast.metric).toBe("checkout_conversion");
    expect(res.ast.method).toBe("ratio_of_sums");
    expect(res.ast.filters).toEqual([{ field: "market", op: "eq", value: "DE" }]);
    expect(res.ast.comparisonWindow).toEqual(DATASET_WINDOWS.baseline);
    expect(res.ast.groupBy).toEqual([]);
  });

  it("does not confuse English words (at, it, be) with country codes (AT, IT, BE)", () => {
    const q1 = parseNaturalLanguageToAst("How is conversion at checkout in Germany?");
    expect(q1.ok).toBe(true);
    if (q1.ok) {
      expect(q1.ast.filters).toEqual([{ field: "market", op: "eq", value: "DE" }]);
    }

    const q2 = parseNaturalLanguageToAst("Is it worse in Spain?");
    expect(q2.ok).toBe(true);
    if (q2.ok) {
      expect(q2.ast.filters).toEqual([{ field: "market", op: "eq", value: "ES" }]);
    }

    const q3 = parseNaturalLanguageToAst("What would be the conversion in France?");
    expect(q3.ok).toBe(true);
    if (q3.ok) {
      expect(q3.ast.filters).toEqual([{ field: "market", op: "eq", value: "FR" }]);
    }
  });

  it("matches uppercase 2-letter country codes as standalone words", () => {
    const res = parseNaturalLanguageToAst("conversion in DE vs AT");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.ast.metric).toBe("checkout_conversion");
    expect(res.ast.filters).toEqual([{ field: "market", op: "in", values: ["DE", "AT"] }]);
  });

  it("returns ok: false for unrecognized input instead of defaulting to global conversion", () => {
    const res = parseNaturalLanguageToAst("bananas");
    expect(res.ok).toBe(false);
    if (res.ok) return;

    expect(res.input).toBe("bananas");
    expect(res.reason.length).toBeGreaterThan(10);
  });

  it("parses desktop vs mobile comparison as a device breakdown", () => {
    const res = parseNaturalLanguageToAst("Compare desktop vs mobile conversion in Germany");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.ast.metric).toBe("checkout_conversion");
    expect(res.ast.filters).toEqual([{ field: "market", op: "eq", value: "DE" }]);
    expect(res.ast.groupBy).toEqual(["device"]);
    expect(res.ast.comparisonWindow).toEqual(DATASET_WINDOWS.baseline);
  });

  it("assigns valid methods per metric for revenue, orders, and sessions", () => {
    const rev = parseNaturalLanguageToAst("Revenue by market");
    expect(rev.ok).toBe(true);
    if (rev.ok) {
      expect(rev.ast.metric).toBe("revenue_eur");
      expect(rev.ast.method).toBe("sum");
      expect(rev.ast.groupBy).toEqual(["market"]);
    }

    const ord = parseNaturalLanguageToAst("Orders for burner kit in ES and FR");
    expect(ord.ok).toBe(true);
    if (ord.ok) {
      expect(ord.ast.metric).toBe("orders");
      expect(ord.ast.method).toBe("sum");
      expect(ord.ast.filters).toEqual([
        { field: "market", op: "in", values: ["ES", "FR"] },
        { field: "product_line", op: "eq", value: "burner_kit" },
      ]);
    }

    const sess = parseNaturalLanguageToAst("Daily sessions on mobile in Spain");
    expect(sess.ok).toBe(true);
    if (sess.ok) {
      expect(sess.ast.metric).toBe("sessions");
      expect(sess.ast.method).toBe("count");
      expect(sess.ast.groupBy).toEqual(["event_date"]);
      expect(sess.ast.filters).toEqual([
        { field: "market", op: "eq", value: "ES" },
        { field: "device", op: "eq", value: "mobile" },
      ]);
    }
  });

  it('parses "Which market dropped the most?" as market comparison ordered by delta ascending', () => {
    const res = parseNaturalLanguageToAst("Which market dropped the most?");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.ast.groupBy).toEqual(["market"]);
    expect(res.ast.comparisonWindow).toEqual(DATASET_WINDOWS.baseline);
    expect(res.ast.orderBy).toBe("delta_rel_asc");

    const compiled = compileAstToSql(res.ast);
    expect(compiled.sql).toContain("ORDER BY delta_rel ASC NULLS LAST");
  });

  it('parses "Conversion by day vs previous period" with a visible warning instead of dropping silently', () => {
    const res = parseNaturalLanguageToAst("Conversion by day vs previous period");
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.ast.metric).toBe("checkout_conversion");
    expect(res.ast.groupBy).toEqual(["event_date"]);
    expect(res.ast.comparisonWindow).toBeUndefined();
    expect(res.warning).toBe("Period comparison isn't available with a daily breakdown.");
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

  it('round-trips orderBy for "Which market dropped the most?"', () => {
    const parsed = parseNaturalLanguageToAst("Which market dropped the most?");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const params = serializeQueryStateToParams(parsed.ast, {
      question: "Which market dropped the most?",
    });
    expect(params.get("orderBy")).toBe("delta_rel_asc");

    const decoded = deserializeQueryStateFromParams(params);
    expect(decoded?.ast.orderBy).toBe("delta_rel_asc");
    expect(decoded?.ast).toEqual(parsed.ast);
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
