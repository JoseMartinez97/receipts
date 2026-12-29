import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildClaimFromResult,
  buildDailyChallenge,
  classifyVerificationResult,
  F1_TEAMS,
  type F1Window,
  type FilterPredicate,
  type QueryASTInput,
  QueryASTSchema,
  type StructuredClaimInput,
  verifyClaim,
} from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

const driver = (value: string) => [{ field: "driver_code" as const, op: "eq" as const, value }];
const rounds = (season: 2023 | 2024 | 2025, fromRound: number, toRound = fromRound) => ({
  kind: "rounds" as const,
  season,
  fromRound,
  toRound,
});

/** Lawson 80.266s vs Tsunoda 80.140s: Lawson was slower overall, faster on every shared tyre. */
const lawVsTsu: QueryASTInput = {
  metric: "avg_lap_time",
  method: "weighted",
  window: rounds(2023, 13),
  filters: driver("LAW"),
  comparisonFilters: driver("TSU"),
};

const verYearOnYear: QueryASTInput = {
  metric: "points_total",
  method: "sum",
  window: rounds(2025, 1, 12),
  comparisonWindow: rounds(2024, 1, 12),
  filters: driver("VER"),
};

describe("Layer 3 prose checks", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);
  afterAll(() => session.close());

  async function check(claim: Omit<StructuredClaimInput, "id" | "title">) {
    const res = await verifyClaim({ id: "t", title: "t", ...claim }, session);
    return {
      status: res.status,
      codes: res.issues.filter((i) => i.severity !== "warning").map((i) => i.code),
    };
  }
  const checkLaw = (prose: string) =>
    check({ ast: lawVsTsu, claimedValue: 0.126, unit: "absolute_delta", prose });
  const checkVer = (prose: string) =>
    check({ ast: verYearOnYear, claimedValue: -0.3529, unit: "relative_delta", prose });

  describe("direction", () => {
    it.each([
      "At the 2023 Dutch GP, Lawson was 0.126s slower per lap than Tsunoda.",
      "At the 2023 Dutch GP, Tsunoda was 0.126s faster per lap than Lawson.",
      "Compared with Tsunoda, Lawson was 0.126s slower per lap.",
      "Lawson trailed Tsunoda by 0.126s per lap.",
      "Lawson was outpaced by Tsunoda by 0.126s per lap.",
      "Lawson averaged 80.266s per lap vs Tsunoda's 80.140s (+0.126s slower overall).",
      "Lawson was 0.126s slower than Tsunoda overall, although Lawson was faster on Soft tyres.",
    ])("verifies: %s", async (prose) => {
      expect(await checkLaw(prose)).toEqual({ status: "verified", codes: [] });
    });

    it.each([
      "At the 2023 Dutch GP, Lawson was 0.126s faster per lap than Tsunoda.",
      "At the 2023 Dutch GP, Tsunoda was 0.126s slower per lap than Lawson.",
      "Compared with Tsunoda, Lawson was 0.126s faster per lap.",
      "Lawson beat Tsunoda by 0.126s per lap.",
      "Tsunoda was outpaced by Lawson by 0.126s per lap.",
      "Lawson had a lower average lap time than Tsunoda, by 0.126s.",
    ])("rejects a reversed comparison: %s", async (prose) => {
      expect(await checkLaw(prose)).toEqual({
        status: "rejected",
        codes: ["CONTRADICTED_DIRECTION"],
      });
    });

    it("checks year-on-year trends and from/to order", async () => {
      expect(
        (await checkVer("Verstappen's points dropped 35.3% over Rounds 1–12 from 2024 to 2025."))
          .status,
      ).toBe("verified");
      expect(
        (await checkVer("Verstappen's points rose 35.3% over Rounds 1–12 from 2024 to 2025."))
          .codes,
      ).toEqual(["CONTRADICTED_DIRECTION"]);
      expect(
        (await checkVer("Verstappen's points went from 165 in 2024 to 255 in 2025.")).codes,
      ).toContain("CONTRADICTED_DIRECTION");
    });

    it("checks a tyre claim against that tyre even without a Simpson reversal", async () => {
      expect((await checkLaw("Lawson was slower than Tsunoda on Soft tyres.")).codes).toEqual([
        "CONTRADICTED_CAUSAL_PROSE",
      ]);
    });
  });

  describe("who and what the sentence is about", () => {
    it.each([
      [
        "other drivers",
        "At the 2023 Dutch GP, Hamilton was 0.126s slower per lap than Verstappen.",
      ],
      ["one wrong driver", "Lawson was 0.126s slower per lap than Verstappen."],
      ["wrong race", "At the 2023 British GP, Lawson was 0.126s slower per lap than Tsunoda."],
      ["swapped values", "Lawson averaged 80.140s per lap and Tsunoda averaged 80.266s."],
    ])("rejects %s", async (_label, prose) => {
      const res = await checkLaw(prose);
      expect(res.status).toBe("rejected");
      expect(res.codes).toContain("WRONG_SUBJECT");
    });

    it("rejects a different metric with the right number", async () => {
      const podiums = {
        ast: {
          metric: "gp_podiums" as const,
          method: "count" as const,
          window: rounds(2023, 1, 22),
          filters: driver("ALO"),
        },
        claimedValue: 8,
        unit: "count" as const,
      };
      expect((await check({ ...podiums, prose: "Alonso took 8 podiums in 2023." })).status).toBe(
        "verified",
      );
      expect((await check({ ...podiums, prose: "Alonso took 8 wins in 2023." })).codes).toEqual([
        "WRONG_SUBJECT",
      ]);
    });

    it("does not read everyday words as driver codes, and accepts accents", async () => {
      const ast = {
        metric: "points_total" as const,
        method: "sum" as const,
        window: rounds(2025, 1, 24),
        filters: driver("HUL"),
      };
      const row = session.queryAst(ast).rows[0];
      const pts = Number(row?.["value"]);
      const res = await check({
        ast,
        claimedValue: pts,
        unit: "points",
        prose: `Nico Hülkenberg had ${pts} points in 2025.`,
      });
      expect(res).toEqual({ status: "verified", codes: [] });
    });
  });

  it("rejects invented numbers written as words", async () => {
    const res = await checkLaw(
      "Lawson was 0.126s slower per lap than Tsunoda, losing five places.",
    );
    expect(res).toEqual({ status: "rejected", codes: ["UNGROUNDED_PROSE_NUMBER"] });
  });

  describe("inconclusive", () => {
    it.each([
      ["a cause", "Lawson was 0.126s slower per lap than Tsunoda because of a cooling problem."],
      ["a negation", "Lawson was not 0.126s slower per lap than Tsunoda."],
      ["a top-N reference", "Lawson was 0.126s slower per lap than Tsunoda, outside the top 10."],
      ["an extra driver", "Lawson was 0.126s slower per lap than Tsunoda, with Norris watching."],
      ["nobody named", "The gap was 0.126s per lap."],
      ["a sporting fact", "Lawson was 0.126s slower per lap than Tsunoda and retired."],
    ])("does not approve %s", async (_label, prose) => {
      expect(await checkLaw(prose)).toEqual({
        status: "inconclusive",
        codes: ["UNVERIFIABLE_PROSE"],
      });
    });
  });

  it("does not approve half a season described as the whole one", async () => {
    expect((await checkVer("Verstappen's points dropped 35.3% from 2024 to 2025.")).status).toBe(
      "inconclusive",
    );
  });

  describe("wordings written after the rules, to look for false approvals", () => {
    const norVsPia: QueryASTInput = {
      metric: "points_total",
      method: "sum",
      window: rounds(2025, 1, 24),
      filters: driver("NOR"),
      comparisonFilters: driver("PIA"),
    };
    const onSoft = [{ field: "compound" as const, op: "eq" as const, value: "SOFT" }];
    const lawVsTsuOnSoft: QueryASTInput = {
      ...lawVsTsu,
      filters: [...driver("LAW"), ...onSoft],
      comparisonFilters: [...driver("TSU"), ...onSoft],
    };

    it.each([
      [lawVsTsu, "verified", "Lawson's average lap was 80.266s, compared to 80.140s for Tsunoda."],
      [lawVsTsu, "verified", "80.266s for Lawson versus 80.140s for Tsunoda."],
      [
        lawVsTsu,
        "verified",
        "Tsunoda had the lower average lap time, 80.140s vs Lawson's 80.266s.",
      ],
      [lawVsTsu, "rejected", "80.140s for Lawson versus 80.266s for Tsunoda."],
      [lawVsTsu, "rejected", "Lawson averaged 80.266s, 0.126s faster than Tsunoda's 80.140s."],
      [lawVsTsu, "rejected", "Lawson and Tsunoda had identical pace."],
      [lawVsTsu, "rejected", "Lawson was 0.126s slower than Tsunoda on Soft tyres."],
      [lawVsTsu, "rejected", "Lawson was 0.126% slower than Tsunoda."],
      [lawVsTsu, "rejected", "Lawson was slower than Tsunoda over 13 laps."],
      [lawVsTsu, "inconclusive", "Neither Lawson nor Tsunoda was faster."],
      [lawVsTsu, "inconclusive", "Lawson was hardly slower than Tsunoda."],
      [lawVsTsu, "inconclusive", "Lawson was 0.126s behind Tsunoda."],
      [lawVsTsu, "inconclusive", "Lawson was 0.126s slower than Tsunoda in 2023."],
      [
        verYearOnYear,
        "verified",
        "Verstappen scored 165 points in Rounds 1–12 of 2025, down from 255 in 2024.",
      ],
      [
        verYearOnYear,
        "rejected",
        "Verstappen scored 255 points in Rounds 1–12 of 2025, up from 165 in 2024.",
      ],
      [
        verYearOnYear,
        "rejected",
        "Verstappen scored fewer points in 2024 than in 2025 over Rounds 1–12.",
      ],
      [norVsPia, "verified", "Piastri was outscored by Norris in 2025."],
      [norVsPia, "rejected", "Norris was outscored by Piastri in 2025."],
      [lawVsTsuOnSoft, "verified", "Lawson was faster than Tsunoda on Soft tyres."],
      [lawVsTsuOnSoft, "rejected", "Lawson was faster than Tsunoda on Hard tyres."],
      [lawVsTsuOnSoft, "inconclusive", "Lawson was faster than Tsunoda."],
    ] as const)("%#", async (ast, expected, prose) => {
      const isPace = ast.metric === "avg_lap_time";
      const row = session.queryAst(ast).rows[0];
      const res = await check({
        ast,
        claimedValue: Number(row?.[isPace ? "delta_abs" : "delta_rel"]),
        unit: isPace ? "absolute_delta" : "relative_delta",
        prose,
      });
      expect(res.status, prose).toBe(expected);
    });
  });

  describe("properties over real data", () => {
    const asts: QueryASTInput[] = [];
    const pairs = [
      ["NOR", "PIA"],
      ["LEC", "HAM"],
      ["RUS", "VER"],
      ["GAS", "OCO"],
      ["ALB", "SAI"],
    ] as const;
    for (const [a, b] of pairs) {
      for (const round of [3, 8, 12, 16, 21]) {
        asts.push({
          metric: "avg_lap_time",
          method: "weighted",
          window: rounds(2024, round),
          filters: driver(a),
          comparisonFilters: driver(b),
        });
      }
      asts.push({
        metric: "points_total",
        method: "sum",
        window: rounds(2025, 1, 24),
        filters: driver(a),
        comparisonFilters: driver(b),
      });
      asts.push({ ...verYearOnYear, filters: driver(a) } as QueryASTInput);
      asts.push({
        ...verYearOnYear,
        window: rounds(2024, 1, 12),
        comparisonWindow: rounds(2025, 1, 12),
        filters: driver(a),
      } as QueryASTInput);
    }

    it("approves every sentence the app writes, and none once reversed or renamed", async () => {
      const opposite: Record<string, string> = {
        faster: "slower",
        slower: "faster",
        rose: "fell",
        fell: "rose",
        higher: "lower",
        lower: "higher",
      };
      let reversed = 0;
      let renamed = 0;
      for (const ast of asts) {
        const claim = buildClaimFromResult(ast, session.queryAst(ast));
        if (!claim) continue;
        const original = await verifyClaim(claim, session);
        expect(original.status, claim.prose).toBe("verified");

        const flipped = claim.prose.replace(
          /\b(faster|slower|rose|fell|higher|lower)\b/,
          (w) => opposite[w] ?? w,
        );
        if (flipped !== claim.prose) {
          const res = await verifyClaim({ ...claim, prose: flipped }, session);
          expect(res.status, flipped).toBe("rejected");
          reversed++;
        }

        const swappedName = claim.prose.replace(/for [A-Z]\w+ [A-Z]\w+/, "for Lance Stroll");
        const res = await verifyClaim({ ...claim, prose: swappedName }, session);
        expect(res.status, swappedName).toBe("rejected");
        renamed++;
      }
      expect(reversed).toBeGreaterThan(25);
      expect(renamed).toBeGreaterThan(30);
    });

    it("reads every kind of sentence the app can write: metrics, subjects and periods", async () => {
      const on = (field: FilterPredicate["field"], value: string): FilterPredicate => ({
        field,
        op: "eq",
        value,
      });
      const metrics = [
        ["avg_lap_time", "weighted"],
        ["avg_pit_lane_time", "weighted"],
        ["points_total", "sum"],
        ["points_per_round", "ratio_of_sums"],
        ["gp_wins", "count"],
        ["gp_podiums", "count"],
        ["clean_laps", "count"],
      ];
      const windows: F1Window[] = [
        rounds(2023, 1, 22),
        rounds(2025, 1, 12),
        rounds(2024, 21),
        { kind: "stint", season: 2024, round: 12, stintNumber: 2 },
      ];
      const lec = on("driver_code", "LEC");
      const medium = on("compound", "MEDIUM");
      const subjects: [FilterPredicate[], FilterPredicate[]?][] = [
        [[]],
        [driver("HUL"), driver("PER")],
        [[on("team_name", "Ferrari")], [on("team_name", "Red Bull Racing")]],
        ...F1_TEAMS.map((t): [FilterPredicate[]] => [[on("team_name", t)]]),
        [
          [lec, medium],
          [on("driver_code", "SAI"), medium],
        ],
        [[lec, on("weather", "dry")]],
        [[lec, on("circuit_short_name", "Monza")]],
        [[lec, on("session_name", "Race")]],
        [[lec, on("session_name", "Sprint")]],
      ];

      let checked = 0;
      for (const [metric, method] of metrics) {
        for (const window of windows) {
          for (const [filters, comparisonFilters] of subjects) {
            for (const againstPriorYear of [false, true]) {
              const hasPriorYear = window.kind === "rounds" && window.season > 2023;
              if (againstPriorYear && (comparisonFilters || !hasPriorYear)) continue;
              const parsed = QueryASTSchema.safeParse({
                metric,
                method,
                window,
                filters,
                ...(comparisonFilters ? { comparisonFilters } : {}),
                ...(againstPriorYear
                  ? { comparisonWindow: { ...window, season: window.season - 1 } }
                  : {}),
              });
              if (!parsed.success) continue;
              // Only the laps table has tyre, weather and circuit columns.
              const needsLaps = filters.some((f) => /compound|weather|circuit/.test(f.field));
              if (needsLaps && metric !== "avg_lap_time" && metric !== "clean_laps") continue;
              const claim = buildClaimFromResult(parsed.data, session.queryAst(parsed.data));
              if (!claim) continue;
              const res = await verifyClaim(claim, session);
              expect(
                res.issues.filter((i) => i.layer === 3),
                claim.prose,
              ).toEqual([]);
              checked++;
            }
          }
        }
      }
      expect(checked).toBeGreaterThan(400);
    }, 60_000);

    it("keeps the expected verdict on 60 days of the daily game", async () => {
      for (let day = 0; day < 60; day++) {
        const key = new Date(Date.UTC(2026, 11, 1 + day)).toISOString().slice(0, 10);
        const challenge = await buildDailyChallenge(session, key, 0);
        for (const round of challenge.rounds) {
          const res = await verifyClaim(round.claim, session);
          expect(res.status, `${key}: ${round.claim.prose}`).not.toBe("inconclusive");
          expect(classifyVerificationResult(res), round.claim.prose).toBe(round.expectedVerdict);
        }
      }
    }, 60_000);
  });
});
