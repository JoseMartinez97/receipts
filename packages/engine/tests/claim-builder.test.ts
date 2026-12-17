import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildClaimFromResult, verifyClaim } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("F1 buildClaimFromResult", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("builds a verified-with-caveats claim on 2023 Dutch GP LAW vs TSU", async () => {
    const ast = {
      metric: "avg_lap_time" as const,
      method: "weighted" as const,
      window: { kind: "rounds" as const, season: 2023 as const, fromRound: 13, toRound: 13 },
      filters: [{ field: "driver_code" as const, op: "eq" as const, value: "LAW" }],
      comparisonFilters: [{ field: "driver_code" as const, op: "eq" as const, value: "TSU" }],
    };
    const res = session.queryAst(ast);
    const claim = buildClaimFromResult(ast, res);
    expect(claim).not.toBeNull();
    if (!claim) return;

    const verification = await verifyClaim(claim, session);
    expect(verification.status).toBe("verified");
    expect(verification.issues.map((i) => i.code)).toEqual(["SIMPSON_PARADOX"]);
  });

  it("builds a clean verified claim for Norris 2025 championship points and returns null on groupBy", async () => {
    const scalarAst = {
      metric: "points_total" as const,
      method: "sum" as const,
      window: { kind: "rounds" as const, season: 2025 as const, fromRound: 1, toRound: 24 },
      filters: [{ field: "driver_code" as const, op: "eq" as const, value: "NOR" }],
    };
    const claim = buildClaimFromResult(scalarAst, session.queryAst(scalarAst));
    expect(claim).not.toBeNull();
    if (claim) {
      const verification = await verifyClaim(claim, session);
      expect(verification.status).toBe("verified");
      expect(verification.issues).toEqual([]);
    }

    const groupedAst = { ...scalarAst, groupBy: ["round_number" as const] };
    expect(buildClaimFromResult(groupedAst, session.queryAst(groupedAst))).toBeNull();
  });
});
