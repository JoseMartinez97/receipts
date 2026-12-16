import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildLiarTraps, verifyClaim } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("Liar Mode deterministic traps", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("produces the exact expected verdict and issue code for all 4 analytical traps", async () => {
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

    const simpson = results.get("simpson_paradox");
    expect(simpson?.status).toBe("verified");
    expect(simpson?.issues.map((i) => i.code)).toContain("SIMPSON_PARADOX");
    expect(simpson?.issues.every((i) => i.severity === "warning")).toBe(true);

    const windows = results.get("incomparable_windows");
    expect(windows?.status).toBe("rejected");
    expect(windows?.issues.map((i) => i.code)).toContain("INCOMPARABLE_WINDOWS");

    const prose = results.get("ungrounded_prose");
    expect(prose?.status).toBe("rejected");
    expect(prose?.issues.map((i) => i.code)).toContain("UNGROUNDED_PROSE_NUMBER");
  });
});
