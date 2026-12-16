import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildClaimFromResult, DATASET_WINDOWS, verifyClaim } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("buildClaimFromResult", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("builds an honest DE comparison claim that verifies with Simpson warning (caveats)", async () => {
    const ast = {
      metric: "checkout_conversion" as const,
      method: "ratio_of_sums" as const,
      window: DATASET_WINDOWS.current,
      comparisonWindow: DATASET_WINDOWS.baseline,
      filters: [{ field: "market" as const, op: "eq" as const, value: "DE" }],
    };

    const execResult = session.queryAst(ast);
    const claim = buildClaimFromResult(ast, execResult);
    expect(claim).not.toBeNull();
    if (!claim) return;

    const verification = await verifyClaim(claim, session);
    expect(verification.status).toBe("verified");
    expect(verification.issues).toHaveLength(1);
    expect(verification.issues[0]?.code).toBe("SIMPSON_PARADOX");
    expect(verification.issues[0]?.severity).toBe("warning");
    expect(verification.issues[0]?.message).toContain("By device:");
  });

  it("builds a clean revenue claim without comparison that verifies with zero issues", async () => {
    const ast = {
      metric: "revenue_eur" as const,
      method: "sum" as const,
      window: DATASET_WINDOWS.current,
      filters: [],
    };

    const execResult = session.queryAst(ast);
    const claim = buildClaimFromResult(ast, execResult);
    expect(claim).not.toBeNull();
    if (!claim) return;

    const verification = await verifyClaim(claim, session);
    expect(verification.status).toBe("verified");
    expect(verification.issues).toEqual([]);
  });

  it("returns null for grouped queries", () => {
    const ast = {
      metric: "checkout_conversion" as const,
      method: "ratio_of_sums" as const,
      window: DATASET_WINDOWS.current,
      groupBy: ["device" as const],
    };

    const execResult = session.queryAst(ast);
    expect(buildClaimFromResult(ast, execResult)).toBeNull();
  });
});
