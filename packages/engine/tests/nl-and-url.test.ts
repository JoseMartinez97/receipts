import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEMO_QUESTION,
  deserializeQueryStateFromParams,
  parseNaturalLanguageToAst,
  serializeQueryStateToParams,
} from "../src/index.js";

describe("F1 NL parser and URL round-trip", () => {
  it("parses the default demo question into LAW vs TSU at 2023 Dutch GP", () => {
    const res = parseNaturalLanguageToAst(DEFAULT_DEMO_QUESTION);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.ast.metric).toBe("avg_lap_time");
    expect(res.ast.window).toEqual({ kind: "rounds", season: 2023, fromRound: 13, toRound: 13 });
    expect(res.ast.filters).toEqual([{ field: "driver_code", op: "eq", value: "LAW" }]);
    expect(res.ast.comparisonFilters).toEqual([{ field: "driver_code", op: "eq", value: "TSU" }]);
  });

  it("recognizes F1 drivers, teams, circuits, avg_of_race_means, and returns ok=false on nonsense", () => {
    const nor = parseNaturalLanguageToAst("Lando Norris points in 2025 vs 2024");
    expect(nor.ok).toBe(true);
    if (nor.ok) {
      expect(nor.ast.metric).toBe("points_total");
      expect(nor.ast.comparisonWindow).toEqual({
        kind: "rounds",
        season: 2024,
        fromRound: 1,
        toRound: 24,
      });
    }

    const pit = parseNaturalLanguageToAst("McLaren pit stop avg of race means in 2025");
    expect(pit.ok).toBe(true);
    if (pit.ok) {
      expect(pit.ast.metric).toBe("avg_pit_lane_time");
      expect(pit.ast.method).toBe("avg_of_race_means");
    }

    const junk = parseNaturalLanguageToAst("bananas");
    expect(junk.ok).toBe(false);
  });

  it("serializes and deserializes F1 ASTs with comparisonFilters, orderBy, and surface", () => {
    const ast = {
      metric: "avg_lap_time" as const,
      method: "weighted" as const,
      window: { kind: "rounds" as const, season: 2023 as const, fromRound: 13, toRound: 13 },
      filters: [{ field: "driver_code" as const, op: "eq" as const, value: "LAW" }],
      comparisonFilters: [{ field: "driver_code" as const, op: "eq" as const, value: "TSU" }],
      groupBy: ["compound" as const],
      orderBy: "delta_abs_asc" as const,
    };

    const params = serializeQueryStateToParams(ast, {
      surface: "compact",
      question: "Lawson vs Tsunoda",
    });
    const decoded = deserializeQueryStateFromParams(params);
    expect(decoded).not.toBeNull();
    expect(decoded?.ast).toEqual(ast);
    expect(decoded?.surface).toBe("compact");
    expect(decoded?.question).toBe("Lawson vs Tsunoda");
  });
});
