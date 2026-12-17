import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyClaim } from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("3-layer F1 verifyClaim pipeline", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("verifies honest Haas F1 Team claims without choking on 'F1' token", async () => {
    const res = await verifyClaim(
      {
        id: "haas-pts-2025",
        title: "Haas F1 Team 2025 points",
        ast: {
          metric: "points_total",
          method: "sum",
          window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
          filters: [{ field: "team_name", op: "eq", value: "Haas F1 Team" }],
        },
        claimedValue: 79,
        unit: "points",
        prose: "Haas F1 Team scored 79 points across Rounds 1–24 in 2025.",
      },
      session,
    );
    expect(res.status).toBe("verified");
    expect(res.issues).toEqual([]);
  });

  it("computes weighted correctedValue when AVG_OF_RATIOS fails", async () => {
    const res = await verifyClaim(
      {
        id: "bor-avg-means",
        title: "BOR 2025 unweighted race means",
        ast: {
          metric: "avg_lap_time",
          method: "avg_of_race_means",
          window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
          filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
        },
        claimedValue: 88.569,
        unit: "seconds",
        prose: "Across 2025 Rounds 1–24, Bortoleto averaged 88.569s per lap.",
      },
      session,
    );
    expect(res.status).toBe("rejected");
    expect(res.issues.map((i) => i.code)).toContain("AVG_OF_RATIOS");
    expect(res.correctedValue).toBeCloseTo(87.497, 2);
    expect(res.correctedValue).not.toBeCloseTo(res.actualValue ?? 0, 1);
  });

  it("computes equal-round correctedValue on INCOMPARABLE_WINDOWS", async () => {
    const res = await verifyClaim(
      {
        id: "ver-r12-vs-r24",
        title: "VER 2025 R1-12 vs 2024 R1-24",
        ast: {
          metric: "points_total",
          method: "sum",
          window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 12 },
          comparisonWindow: { kind: "rounds", season: 2024, fromRound: 1, toRound: 24 },
          filters: [{ field: "driver_code", op: "eq", value: "VER" }],
        },
        claimedValue: -0.6224,
        unit: "relative_delta",
        prose:
          "Verstappen's scoring dropped 62.2% from 437 in 2024 Rounds 1–24 to 165 in 2025 Rounds 1–12.",
      },
      session,
    );
    expect(res.status).toBe("rejected");
    expect(res.issues.map((i) => i.code)).toEqual(["INCOMPARABLE_WINDOWS"]);
    expect(res.correctedValue).toBeCloseTo(-0.3529, 3);
  });

  it("rejects false causal prose on Simpson's paradox while passing neutral prose as caveat", async () => {
    const baseAst = {
      metric: "avg_lap_time" as const,
      method: "weighted" as const,
      window: { kind: "rounds" as const, season: 2023 as const, fromRound: 13, toRound: 13 },
      filters: [{ field: "driver_code" as const, op: "eq" as const, value: "LAW" }],
      comparisonFilters: [{ field: "driver_code" as const, op: "eq" as const, value: "TSU" }],
    };

    const falseCausal = await verifyClaim(
      {
        id: "simpson-bad",
        title: "LAW vs TSU",
        ast: baseAst,
        claimedValue: 0.126,
        unit: "absolute_delta",
        prose:
          "At 2023 Round 13, Tsunoda beat Lawson (80.140s vs 80.266s) because Tsunoda was faster on Soft and Intermediate tyres.",
      },
      session,
    );
    expect(falseCausal.status).toBe("rejected");
    expect(falseCausal.issues.map((i) => i.code)).toContain("CONTRADICTED_CAUSAL_PROSE");

    const neutral = await verifyClaim(
      {
        id: "simpson-neutral",
        title: "LAW vs TSU",
        ast: baseAst,
        claimedValue: 0.126,
        unit: "absolute_delta",
        prose:
          "At 2023 Round 13, Lawson averaged 80.266s vs Tsunoda's 80.140s (+0.126s overall), even though Lawson was faster on both Soft and Intermediate compounds.",
      },
      session,
    );
    expect(neutral.status).toBe("verified");
    expect(neutral.issues.map((i) => i.code)).toEqual(["SIMPSON_PARADOX"]);
  });

  it("flags invented prose numbers without striking headline on L3-only errors", async () => {
    const res = await verifyClaim(
      {
        id: "nor-ungrounded",
        title: "Norris 2025 points",
        ast: {
          metric: "points_total",
          method: "sum",
          window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
          filters: [{ field: "driver_code", op: "eq", value: "NOR" }],
        },
        claimedValue: 423,
        unit: "points",
        prose: "Norris scored 423 points across Rounds 1–24 in 2025, winning by 14 points.",
      },
      session,
    );
    expect(res.status).toBe("rejected");
    expect(res.issues.map((i) => i.code)).toEqual(["UNGROUNDED_PROSE_NUMBER"]);
    expect(res.correctedValue).toBeUndefined();
  });
});
