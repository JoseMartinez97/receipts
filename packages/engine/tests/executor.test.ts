import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHECKOUT_SESSIONS_SCHEMA, DATASET_WINDOWS, detectSimpsonParadox } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("DuckDB-WASM execution against Socarrat & Co.", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("executes DE comparison query and confirms Simpson's Paradox via real SQL", () => {
    const aggResult = session.queryAst({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: DATASET_WINDOWS.current,
      comparisonWindow: DATASET_WINDOWS.baseline,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: [],
    });

    const aggRow = aggResult.rows[0];
    expect(aggRow).toBeDefined();
    const aggDeltaAbs = Number(aggRow?.["delta_abs"]);
    const aggDeltaRel = Number(aggRow?.["delta_rel"]);
    expect(aggDeltaAbs).toBeLessThan(0);
    expect(aggDeltaRel).toBeLessThan(-0.15);

    const byDeviceResult = session.queryAst({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: DATASET_WINDOWS.current,
      comparisonWindow: DATASET_WINDOWS.baseline,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: ["device"],
    });

    expect(byDeviceResult.rows).toHaveLength(2);
    const subgroups = byDeviceResult.rows.map((row) => ({
      segment: String(row["device"]),
      deltaAbs: Number(row["delta_abs"]),
    }));

    const simpsonIssue = detectSimpsonParadox(aggDeltaAbs, subgroups);
    expect(simpsonIssue).not.toBeNull();
    expect(simpsonIssue?.code).toBe("SIMPSON_PARADOX");
  });

  it("proves avg_of_ratios produces a measurably different value from ratio_of_sums", () => {
    const valid = session.queryAst({
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: DATASET_WINDOWS.current,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: [],
    });

    const invalid = session.queryAst({
      metric: "checkout_conversion",
      method: "avg_of_ratios",
      window: DATASET_WINDOWS.current,
      filters: [{ field: "market", op: "eq", value: "DE" }],
      groupBy: [],
    });

    const validVal = Number(valid.rows[0]?.["value"]);
    const invalidVal = Number(invalid.rows[0]?.["value"]);

    expect(validVal).toBeGreaterThan(0);
    expect(invalidVal).toBeGreaterThan(0);
    // Weekend volume spikes with lower CVR cause unweighted daily average to diverge from true ratio
    expect(Math.abs(validVal - invalidVal)).toBeGreaterThan(0.001);
  });

  it("loads checkout_sessions with the exact shared typed schema (event_date DATE)", () => {
    const described = session.querySql("DESCRIBE checkout_sessions");
    const actualSchema = described.rows.map((r) => [
      String(r["column_name"]),
      String(r["column_type"]),
    ]);

    expect(actualSchema).toEqual(CHECKOUT_SESSIONS_SCHEMA);

    // Ensure DATE values normalize cleanly to YYYY-MM-DD strings
    const sample = session.querySql(
      "SELECT event_date FROM checkout_sessions ORDER BY event_date DESC LIMIT 1",
    );
    expect(sample.rows[0]?.["event_date"]).toBe("2026-03-01");
  });
});
