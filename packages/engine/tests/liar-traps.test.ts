import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildLiarTraps, DATASET_WINDOWS, verifyClaim } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("Liar Mode deterministic traps", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("produces the exact expected verdict, issue code, and correctedValue for all 4 traps", async () => {
    const traps = await buildLiarTraps(session);
    expect(traps).toHaveLength(4);

    const results = new Map(
      await Promise.all(
        traps.map(async (trap) => [trap.id, await verifyClaim(trap.claim, session)] as const),
      ),
    );

    const avg = results.get("avg_of_ratios");
    expect(avg?.status).toBe("rejected");
    expect(avg?.issues.map((i) => i.code)).toContain("AVG_OF_RATIOS");
    expect(avg?.correctedValue).toBeCloseTo(0.2863, 3);
    expect(avg?.correctedValue).not.toBeCloseTo(avg?.claimedValue ?? 0, 3);
    expect(avg?.correctedSql).not.toContain("AVG(daily_value)");

    const simpson = results.get("simpson_paradox");
    expect(simpson?.status).toBe("rejected");
    expect(simpson?.issues.map((i) => i.code)).toContain("SIMPSON_PARADOX");
    expect(simpson?.issues.map((i) => i.code)).toContain("CONTRADICTED_CAUSAL_PROSE");

    const windows = results.get("incomparable_windows");
    expect(windows?.status).toBe("rejected");
    expect(windows?.issues.map((i) => i.code)).toContain("INCOMPARABLE_WINDOWS");
    expect(windows?.correctedValue).toBeCloseTo(simpson?.actualValue ?? 0, 4);

    const prose = results.get("ungrounded_prose");
    expect(prose?.status).toBe("rejected");
    expect(prose?.issues.map((i) => i.code)).toContain("UNGROUNDED_PROSE_NUMBER");
    expect(prose?.issues.every((i) => i.layer === 3)).toBe(true);
    expect(prose?.correctedValue).toBeUndefined();
  });

  it("computes correctedValue ≈ -0.260 for DE avg_of_ratios with period comparison", async () => {
    const ast = {
      metric: "checkout_conversion" as const,
      method: "avg_of_ratios" as const,
      window: DATASET_WINDOWS.current,
      comparisonWindow: DATASET_WINDOWS.baseline,
      filters: [{ field: "market" as const, op: "eq" as const, value: "DE" }],
    };
    const raw = session.queryAst(ast);
    const badDelta = Number(raw.rows[0]?.["delta_rel"]);

    const res = await verifyClaim(
      {
        id: "de-avg-comp",
        title: "DE avg_of_ratios comparison",
        ast,
        claimedValue: badDelta,
        unit: "relative_delta",
        prose: `DE fell ${Math.abs(badDelta * 100).toFixed(1)}% vs the previous 30 days.`,
      },
      session,
    );

    expect(res.status).toBe("rejected");
    expect(res.correctedValue).toBeCloseTo(-0.2598, 3);
    expect(res.correctedValue).not.toBeCloseTo(badDelta, 3);
  });
});
