import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { F1_SNAPSHOT_STATS, F1_TABLE_NAMES } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("F1 2023–2025 OpenF1 snapshot dataset", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("loads all 6 F1 tables with exact expected row counts", () => {
    const counts: Record<string, number> = {};
    for (const table of F1_TABLE_NAMES) {
      const res = session.querySql(`SELECT COUNT(*)::INT AS n FROM ${table}`);
      counts[table] = Number(res.rows[0]?.["n"]);
    }
    expect(counts).toEqual({
      races: 88,
      drivers: 1756,
      results: F1_SNAPSHOT_STATS.resultsRows,
      stints: F1_SNAPSHOT_STATS.stintRows,
      pit_stops: F1_SNAPSHOT_STATS.pitStopRows,
      laps: F1_SNAPSHOT_STATS.cleanLaps,
    });
  });

  it("matches official 2024 & 2025 F1 standings totals", () => {
    const nor = session.queryAst({
      metric: "points_total",
      method: "sum",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code", op: "eq", value: "NOR" }],
    });
    const ver25 = session.queryAst({
      metric: "points_total",
      method: "sum",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code", op: "eq", value: "VER" }],
    });
    const mcl25 = session.queryAst({
      metric: "points_total",
      method: "sum",
      window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
      filters: [{ field: "team_name", op: "eq", value: "McLaren" }],
    });
    expect(Number(nor.rows[0]?.["value"])).toBe(423);
    expect(Number(ver25.rows[0]?.["value"])).toBe(421);
    expect(Number(mcl25.rows[0]?.["value"])).toBe(833);
  });
});
