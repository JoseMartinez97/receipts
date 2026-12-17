import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DATASET_WINDOWS,
  findSimpsonParadoxes,
  type StructuredClaimInput,
  verifyClaim,
} from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

const DE = { field: "market", op: "eq", value: "DE" } as const;

const deDropAst = {
  metric: "checkout_conversion",
  method: "ratio_of_sums",
  window: DATASET_WINDOWS.current,
  comparisonWindow: DATASET_WINDOWS.baseline,
  filters: [DE],
} as const;

describe("verifyClaim — three-layer verification against real DuckDB", () => {
  let session: NodeDuckDbSession;
  let trueDeltaRel: number;
  let trueCurrent: number;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
    const row = session.queryAst(deDropAst).rows[0];
    trueDeltaRel = Number(row?.["delta_rel"]);
    trueCurrent = Number(row?.["current_value"]);
  }, 30_000);

  afterAll(() => session.close());

  const pct = (v: number, d = 0) => (Math.abs(v) * 100).toFixed(d);

  it("verifies a true claim, with a Simpson's paradox caveat by device", async () => {
    const claim: StructuredClaimInput = {
      id: "de-drop",
      title: "DE checkout conversion",
      ast: deDropAst,
      claimedValue: trueDeltaRel,
      unit: "relative_delta",
      prose: `Checkout conversion in DE fell ${pct(trueDeltaRel)}% versus the previous 30 days.`,
    };

    const result = await verifyClaim(claim, session);

    expect(result.status).toBe("verified");
    expect(result.issues.filter((i) => i.severity === "error")).toEqual([]);
    const simpson = result.issues.find((i) => i.code === "SIMPSON_PARADOX");
    expect(simpson?.severity).toBe("warning");
    expect(simpson?.message).toContain("By device");
  });

  it("Layer 1 rejects a number that the data does not support", async () => {
    const result = await verifyClaim(
      {
        id: "de-drop-inflated",
        title: "DE checkout conversion",
        ast: deDropAst,
        claimedValue: -0.42,
        unit: "relative_delta",
        prose: "Checkout conversion in DE fell 42% versus the previous 30 days.",
      },
      session,
    );

    expect(result.status).toBe("rejected");
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain("VALUE_MISMATCH");
    expect(codes).toContain("UNGROUNDED_PROSE_NUMBER"); // "42" is not a verified number
  });

  it("Layer 2 catches avg_of_ratios even though Layer 1 reproduces its number", async () => {
    const ast = {
      metric: "checkout_conversion",
      method: "avg_of_ratios",
      window: DATASET_WINDOWS.current,
      filters: [DE],
    } as const;
    const ownNumber = Number(session.queryAst(ast).rows[0]?.["value"]);

    const result = await verifyClaim(
      {
        id: "de-avg",
        title: "DE conversion",
        ast,
        claimedValue: ownNumber,
        unit: "ratio",
        prose: `DE converts at ${pct(ownNumber, 1)}%.`,
      },
      session,
    );

    expect(result.status).toBe("rejected");
    expect(result.issues.some((i) => i.layer === 1)).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain("AVG_OF_RATIOS");
  });

  it("Layer 3 rejects a correct number wrapped in an invented one", async () => {
    const result = await verifyClaim(
      {
        id: "de-current",
        title: "DE conversion now",
        ast: { ...deDropAst, comparisonWindow: undefined },
        claimedValue: trueCurrent,
        unit: "ratio",
        prose: `DE converts at ${pct(trueCurrent, 1)}%, mostly because 64% of shoppers abandon at payment.`,
      },
      session,
    );

    expect(result.status).toBe("rejected");
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.code).toBe("UNGROUNDED_PROSE_NUMBER");
    expect(result.issues[0]?.message).toContain('"64"');
  });

  it("rejects dates in the text that are outside the query windows", async () => {
    const result = await verifyClaim(
      {
        id: "de-date",
        title: "DE conversion now",
        ast: { ...deDropAst, comparisonWindow: undefined },
        claimedValue: trueCurrent,
        unit: "ratio",
        prose: `Since 2026-02-14, DE converts at ${pct(trueCurrent, 1)}%.`,
      },
      session,
    );

    expect(result.status).toBe("rejected");
    expect(result.issues[0]?.message).toContain("2026-02-14");
  });

  it("refuses malformed claims (delta unit without a comparison window)", async () => {
    await expect(
      verifyClaim(
        {
          id: "bad",
          title: "bad",
          ast: { ...deDropAst, comparisonWindow: undefined },
          claimedValue: -0.2,
          unit: "relative_delta",
          prose: "Fell 20%.",
        },
        session,
      ),
    ).rejects.toThrow();
  });

  it("findSimpsonParadoxes returns the exact triggering dimension (device in DE, market on synthetic data)", async () => {
    const deFindings = await findSimpsonParadoxes(deDropAst, session);
    expect(deFindings).toHaveLength(1);
    expect(deFindings[0]?.dimension).toBe("device");
    expect(deFindings[0]?.issue.code).toBe("SIMPSON_PARADOX");
    expect(deFindings[0]?.issue.severity).toBe("warning");

    // Synthetic executor where Simpson's paradox occurs on `market`
    const marketFindings = await findSimpsonParadoxes(
      {
        metric: "checkout_conversion",
        method: "ratio_of_sums",
        window: DATASET_WINDOWS.current,
        comparisonWindow: DATASET_WINDOWS.baseline,
        filters: [{ field: "device", op: "eq", value: "mobile" }],
      },
      {
        queryAst(ast) {
          const group = ast.groupBy?.[0];
          if (!group) {
            return { rows: [{ delta_abs: -0.05 }], sql: "", durationMs: 0, rowCount: 1 };
          }
          if (group === "market") {
            return {
              rows: [
                { market: "DE", delta_abs: 0.02 },
                { market: "ES", delta_abs: 0.03 },
              ],
              sql: "",
              durationMs: 0,
              rowCount: 2,
            };
          }
          return {
            rows: [
              { [group]: "a", delta_abs: -0.02 },
              { [group]: "b", delta_abs: -0.03 },
            ],
            sql: "",
            durationMs: 0,
            rowCount: 2,
          };
        },
      },
    );

    expect(marketFindings).toHaveLength(1);
    expect(marketFindings[0]?.dimension).toBe("market");
  });

  it("Layer 3 rejects contradicted causal prose on Simpson segments but allows accurate subgroup prose", async () => {
    const badCausal = await verifyClaim(
      {
        id: "de-bad-causal",
        title: "DE conversion drop",
        ast: deDropAst,
        claimedValue: trueDeltaRel,
        unit: "relative_delta",
        prose: `DE conversion fell ${pct(Math.abs(trueDeltaRel), 1)}% vs the previous 30 days because desktop and mobile both got worse.`,
      },
      session,
    );
    expect(badCausal.status).toBe("rejected");
    expect(badCausal.issues.map((i) => i.code)).toContain("CONTRADICTED_CAUSAL_PROSE");

    const accurateSubgroup = await verifyClaim(
      {
        id: "de-good-causal",
        title: "DE conversion drop",
        ast: deDropAst,
        claimedValue: trueDeltaRel,
        unit: "relative_delta",
        prose: `DE conversion fell ${pct(Math.abs(trueDeltaRel), 1)}% vs the previous 30 days, even though desktop and mobile both improved.`,
      },
      session,
    );
    expect(accurateSubgroup.status).toBe("verified");
    expect(accurateSubgroup.issues.map((i) => i.code)).toEqual(["SIMPSON_PARADOX"]);

    const noSegments = await verifyClaim(
      {
        id: "de-no-segments",
        title: "DE conversion drop",
        ast: deDropAst,
        claimedValue: trueDeltaRel,
        unit: "relative_delta",
        prose: `DE conversion fell ${pct(Math.abs(trueDeltaRel), 1)}% vs the previous 30 days.`,
      },
      session,
    );
    expect(noSegments.status).toBe("verified");
    expect(noSegments.issues.map((i) => i.code)).toEqual(["SIMPSON_PARADOX"]);
  });

  it.each([
    "as desktop's share of sessions dropped",
    "as desktop traffic fell",
    "because the device mix shifted and mobile volume grew",
  ])("Layer 3 does not read honest mix-shift prose as a causal claim: %s", async (tail) => {
    const result = await verifyClaim(
      {
        id: "de-mix-shift",
        title: "DE conversion drop",
        ast: deDropAst,
        claimedValue: trueDeltaRel,
        unit: "relative_delta",
        prose: `DE conversion fell ${pct(Math.abs(trueDeltaRel), 1)}% vs the previous 30 days ${tail}.`,
      },
      session,
    );
    expect(result.status).toBe("verified");
    expect(result.issues.map((i) => i.code)).toEqual(["SIMPSON_PARADOX"]);
  });

  it("names contradicted segments in plain English", async () => {
    const result = await verifyClaim(
      {
        id: "de-bad-causal-message",
        title: "DE conversion drop",
        ast: deDropAst,
        claimedValue: trueDeltaRel,
        unit: "relative_delta",
        prose: `DE conversion fell ${pct(Math.abs(trueDeltaRel), 1)}% vs the previous 30 days because desktop and mobile both got worse.`,
      },
      session,
    );
    const causal = result.issues.find((i) => i.code === "CONTRADICTED_CAUSAL_PROSE");
    expect(causal?.message).toBe(
      "The text claims desktop and mobile worsened, but the data shows desktop and mobile actually improved.",
    );
  });
});
