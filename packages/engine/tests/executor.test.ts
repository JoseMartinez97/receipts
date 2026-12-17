import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectSimpsonParadox, F1_TABLE_SCHEMAS } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("DuckDB-WASM execution against F1 2023–2025 snapshot", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("proves 2023 Dutch GP LAW vs TSU Simpson's paradox in real SQL", () => {
    const agg = session.queryAst({
      metric: "avg_lap_time",
      method: "weighted",
      window: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
      filters: [{ field: "driver_code", op: "eq", value: "LAW" }],
      comparisonFilters: [{ field: "driver_code", op: "eq", value: "TSU" }],
    });
    const deltaAbs = Number(agg.rows[0]?.["delta_abs"]);
    expect(deltaAbs).toBeGreaterThan(0.1);

    const byCompound = session.queryAst({
      metric: "avg_lap_time",
      method: "weighted",
      window: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
      filters: [{ field: "driver_code", op: "eq", value: "LAW" }],
      comparisonFilters: [{ field: "driver_code", op: "eq", value: "TSU" }],
      groupBy: ["compound"],
    });

    const subgroups = byCompound.rows.flatMap((row) => {
      const bSample = Number(row["baseline_sample"] ?? 0);
      const cSample = Number(row["current_sample"] ?? 0);
      if (bSample < 3 || cSample < 3) return [];
      return [{ segment: String(row["compound"]), deltaAbs: Number(row["delta_abs"]) }];
    });

    expect(subgroups).toHaveLength(2);
    const simpson = detectSimpsonParadox(deltaAbs, subgroups);
    expect(simpson?.code).toBe("SIMPSON_PARADOX");
  });

  it("proves avg_of_race_means diverges cleanly from weighted lap average for 2025 BOR", () => {
    const weighted = session.queryAst({
      metric: "avg_lap_time",
      method: "weighted",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
    });
    const unweighted = session.queryAst({
      metric: "avg_lap_time",
      method: "avg_of_race_means",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
    });

    const wVal = Number(weighted.rows[0]?.["value"]);
    const uVal = Number(unweighted.rows[0]?.["value"]);
    expect(uVal - wVal).toBeGreaterThan(1.0);
  });

  it("loads laps table with the exact shared typed schema", () => {
    const described = session.querySql("DESCRIBE laps");
    const columns = described.rows.map((r) => [String(r["column_name"]), String(r["column_type"])]);
    expect(columns).toEqual(F1_TABLE_SCHEMAS.laps.map(([c, t]) => [c, t]));
  });
});
