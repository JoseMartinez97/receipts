import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildLiarTraps, verifyClaim } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("F1 Liar Mode showcase traps", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("builds 4 real F1 traps that verify cleanly with expected violation codes", async () => {
    const traps = await buildLiarTraps(session);
    expect(traps).toHaveLength(4);

    const results = await Promise.all(traps.map((t) => verifyClaim(t.claim, session)));

    expect(results[0]?.status).toBe("rejected");
    expect(results[0]?.issues.map((i) => i.code)).toEqual(["AVG_OF_RATIOS"]);
    expect(results[0]?.correctedValue).toBeCloseTo(87.497, 2);

    expect(results[1]?.status).toBe("rejected");
    expect(results[1]?.issues.map((i) => i.code)).toContain("SIMPSON_PARADOX");
    expect(results[1]?.issues.map((i) => i.code)).toContain("CONTRADICTED_CAUSAL_PROSE");

    expect(results[2]?.status).toBe("rejected");
    expect(results[2]?.issues.map((i) => i.code)).toEqual(["INCOMPARABLE_WINDOWS"]);
    expect(results[2]?.correctedValue).toBeCloseTo(-0.3529, 3);

    expect(results[3]?.status).toBe("rejected");
    expect(results[3]?.issues.map((i) => i.code)).toEqual(["UNGROUNDED_PROSE_NUMBER"]);
  });
});
