import type { QueryASTInput } from "../ast/schema.js";
import { F1_DRIVER_NAMES, findF1Race } from "../dataset/f1.js";
import type { StructuredClaim, VerificationResult } from "../verifier/schema.js";
import { StructuredClaimSchema } from "../verifier/schema.js";
import type { AstExecutor } from "../verifier/verify.js";

export type AuditVerdictChoice =
  "verified" | "avg_of_ratios" | "incomparable_windows" | "ungrounded_prose" | "simpson_paradox";

export interface DailyChallengeRound {
  readonly roundId: string;
  readonly index: number;
  readonly contextTag: string;
  readonly analystQuote: string;
  readonly expectedVerdict: AuditVerdictChoice;
  readonly expectedLabel: string;
  readonly explanation: string;
  readonly claim: StructuredClaim;
}

export interface DailyChallengeSet {
  readonly dateKey: string;
  readonly variant: number;
  readonly rounds: readonly DailyChallengeRound[];
}

interface RoundTemplate {
  readonly id: string;
  readonly verdict: AuditVerdictChoice;
  build: (executor: AstExecutor) => Promise<Omit<DailyChallengeRound, "index">>;
}

const VERDICT_LABELS: Record<AuditVerdictChoice, string> = {
  verified: "Verified (backed by telemetry)",
  avg_of_ratios: "Rejected · Mean of race means",
  incomparable_windows: "Rejected · Incomparable windows",
  ungrounded_prose: "Rejected · Invented stat",
  simpson_paradox: "Rejected · Simpson's paradox lie",
};

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function nextPrng(state: { s: number }): number {
  state.s = (state.s + 0x6d2b79f5) | 0;
  let t = Math.imul(state.s ^ (state.s >>> 15), 1 | state.s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffleWithSeed<T>(items: readonly T[], seedStr: string): T[] {
  const arr = [...items];
  const state = { s: hashSeed(seedStr) };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextPrng(state) * (i + 1));
    const tmp = arr[i];
    const swap = arr[j];
    if (tmp !== undefined && swap !== undefined) {
      arr[i] = swap;
      arr[j] = tmp;
    }
  }
  return arr;
}

// ---------------------------------------------------------------- Verified Controls

function makeVerifiedPaceTemplate(
  id: string,
  season: 2023 | 2024 | 2025,
  round: number,
  driver: string,
  team: string,
): RoundTemplate {
  return {
    id,
    verdict: "verified",
    async build(executor) {
      const race = findF1Race(season, round);
      const raceLabel = race ? `${season} ${race.name}` : `${season} Round ${round}`;
      const ast: QueryASTInput = {
        metric: "avg_lap_time",
        method: "weighted",
        window: { kind: "rounds", season, fromRound: round, toRound: round },
        filters: [{ field: "driver_code", op: "eq", value: driver }],
      };
      const res = await executor.queryAst(ast);
      const val = Number(res.rows[0]?.["value"] ?? 0);
      const laps = Number(res.rows[0]?.["sample_count"] ?? 0);
      const name = F1_DRIVER_NAMES[driver] ?? driver;
      const prose = `At the ${raceLabel} (Round ${round}), ${name} averaged ${val.toFixed(3)}s across ${laps} clean green-flag laps.`;
      return {
        roundId: id,
        contextTag: `${raceLabel} · ${name} (${team})`,
        analystQuote: prose,
        expectedVerdict: "verified",
        expectedLabel: VERDICT_LABELS.verified,
        explanation: `True claim: ${val.toFixed(3)}s matches the weighted mean over all ${laps} clean laps in DuckDB, and every number in the sentence is grounded.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${raceLabel} · ${driver} pace`,
          ast,
          claimedValue: val,
          unit: "seconds",
          prose,
        }),
      };
    },
  };
}

function makeVerifiedSeasonPointsTemplate(
  id: string,
  season: 2024 | 2025,
  driver: string,
  team: string,
): RoundTemplate {
  return {
    id,
    verdict: "verified",
    async build(executor) {
      const ast: QueryASTInput = {
        metric: "points_total",
        method: "sum",
        window: { kind: "rounds", season, fromRound: 1, toRound: 24 },
        filters: [{ field: "driver_code", op: "eq", value: driver }],
      };
      const res = await executor.queryAst(ast);
      const pts = Number(res.rows[0]?.["value"] ?? 0);
      const name = F1_DRIVER_NAMES[driver] ?? driver;
      const prose = `${name} scored ${pts} championship points across all 24 rounds of the ${season} season.`;
      return {
        roundId: id,
        contextTag: `${season} Full Season · ${name} (${team})`,
        analystQuote: prose,
        expectedVerdict: "verified",
        expectedLabel: VERDICT_LABELS.verified,
        explanation: `True claim: ${pts} points matches the sum across all ${season} Grands Prix and Sprints in results.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${season} ${driver} points`,
          ast,
          claimedValue: pts,
          unit: "points",
          prose,
        }),
      };
    },
  };
}

// ---------------------------------------------------------------- Avg-of-means Traps

function makeAvgOfMeansPaceTemplate(
  id: string,
  season: 2023 | 2024 | 2025,
  driver: string,
  team: string,
): RoundTemplate {
  return {
    id,
    verdict: "avg_of_ratios",
    async build(executor) {
      const maxRound = season === 2023 ? 22 : 24;
      const badAst: QueryASTInput = {
        metric: "avg_lap_time",
        method: "avg_of_race_means",
        window: { kind: "rounds", season, fromRound: 1, toRound: maxRound },
        filters: [{ field: "driver_code", op: "eq", value: driver }],
      };
      const goodAst: QueryASTInput = { ...badAst, method: "weighted" };
      const [badRes, goodRes] = await Promise.all([
        executor.queryAst(badAst),
        executor.queryAst(goodAst),
      ]);
      const badVal = Number(badRes.rows[0]?.["value"] ?? 0);
      const goodVal = Number(goodRes.rows[0]?.["value"] ?? 0);
      const name = F1_DRIVER_NAMES[driver] ?? driver;
      const prose = `Across the ${season} season (Rounds 1–${maxRound}), ${name} averaged ${badVal.toFixed(3)}s per clean race lap.`;
      return {
        roundId: id,
        contextTag: `${season} Season Pace · ${name} (${team})`,
        analystQuote: prose,
        expectedVerdict: "avg_of_ratios",
        expectedLabel: VERDICT_LABELS.avg_of_ratios,
        explanation: `Unweighted race-mean trap: averaging each GP mean equally inflates slow/short DNF circuits to ${badVal.toFixed(3)}s. Weighted by actual clean laps, ${driver}'s real pace was ${goodVal.toFixed(3)}s.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${season} ${driver} lap pace (avg of race means)`,
          ast: badAst,
          claimedValue: badVal,
          unit: "seconds",
          prose,
        }),
      };
    },
  };
}

function makeAvgOfMeansPitTemplate(
  id: string,
  season: 2023 | 2024 | 2025,
  team: string,
): RoundTemplate {
  return {
    id,
    verdict: "avg_of_ratios",
    async build(executor) {
      const maxRound = season === 2023 ? 22 : 24;
      const badAst: QueryASTInput = {
        metric: "avg_pit_lane_time",
        method: "avg_of_race_means",
        window: { kind: "rounds", season, fromRound: 1, toRound: maxRound },
        filters: [{ field: "team_name", op: "eq", value: team }],
      };
      const goodAst: QueryASTInput = { ...badAst, method: "weighted" };
      const [badRes, goodRes] = await Promise.all([
        executor.queryAst(badAst),
        executor.queryAst(goodAst),
      ]);
      const badVal = Number(badRes.rows[0]?.["value"] ?? 0);
      const goodVal = Number(goodRes.rows[0]?.["value"] ?? 0);
      const prose = `Across ${season} (Rounds 1–${maxRound}), ${team} averaged ${badVal.toFixed(3)}s per pit-lane transit.`;
      return {
        roundId: id,
        contextTag: `${season} Pit Crew · ${team}`,
        analystQuote: prose,
        expectedVerdict: "avg_of_ratios",
        expectedLabel: VERDICT_LABELS.avg_of_ratios,
        explanation: `Unweighted race-mean trap: weighting 1-stop long pit-lane tracks equally with 3-stop races yields ${badVal.toFixed(3)}s instead of the true stop-weighted ${goodVal.toFixed(3)}s.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${season} ${team} pit-lane average`,
          ast: badAst,
          claimedValue: badVal,
          unit: "seconds",
          prose,
        }),
      };
    },
  };
}

// ---------------------------------------------------------------- Simpson Traps

function makeSimpsonTeammateTemplate(
  id: string,
  season: 2023 | 2024 | 2025,
  round: number,
  driverA: string,
  driverB: string,
  team: string,
  compoundsText: string,
): RoundTemplate {
  return {
    id,
    verdict: "simpson_paradox",
    async build(executor) {
      const race = findF1Race(season, round);
      const raceLabel = race ? `${season} ${race.name}` : `${season} Round ${round}`;
      const ast: QueryASTInput = {
        metric: "avg_lap_time",
        method: "weighted",
        window: { kind: "rounds", season, fromRound: round, toRound: round },
        filters: [{ field: "driver_code", op: "eq", value: driverA }],
        comparisonFilters: [{ field: "driver_code", op: "eq", value: driverB }],
      };
      const res = await executor.queryAst(ast);
      const aAvg = Number(res.rows[0]?.["current_value"] ?? 0);
      const bAvg = Number(res.rows[0]?.["baseline_value"] ?? 0);
      const delta = Number(res.rows[0]?.["delta_abs"] ?? 0);
      const nameA = F1_DRIVER_NAMES[driverA] ?? driverA;
      const nameB = F1_DRIVER_NAMES[driverB] ?? driverB;
      const prose = `At the ${raceLabel} (Round ${round}), ${nameB} was faster than teammate ${nameA} (${bAvg.toFixed(3)}s vs ${aAvg.toFixed(3)}s, ${delta.toFixed(3)}s gap) because ${nameB} beat ${nameA} on both ${compoundsText}.`;
      return {
        roundId: id,
        contextTag: `${raceLabel} · ${driverA} vs ${driverB} (${team})`,
        analystQuote: prose,
        expectedVerdict: "simpson_paradox",
        expectedLabel: VERDICT_LABELS.simpson_paradox,
        explanation: `Simpson's paradox: ${nameA} was actually faster than ${nameB} on every shared tyre compound (${compoundsText}), and only trailed overall due to running proportionally more laps on the slower compound.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${raceLabel} · ${driverA} vs ${driverB}`,
          ast,
          claimedValue: delta,
          unit: "absolute_delta",
          prose,
        }),
      };
    },
  };
}

// ---------------------------------------------------------------- Incomparable Windows Traps

function makeIncomparableMidseasonTemplate(
  id: string,
  driver: string,
  team: string,
  midRounds = 12,
): RoundTemplate {
  return {
    id,
    verdict: "incomparable_windows",
    async build(executor) {
      const ast: QueryASTInput = {
        metric: "points_total",
        method: "sum",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: midRounds },
        comparisonWindow: { kind: "rounds", season: 2024, fromRound: 1, toRound: 24 },
        filters: [{ field: "driver_code", op: "eq", value: driver }],
      };
      const eqRes = await executor.queryAst({
        ...ast,
        comparisonWindow: { kind: "rounds", season: 2024, fromRound: 1, toRound: midRounds },
      });
      const res = await executor.queryAst(ast);
      const pts25 = Number(res.rows[0]?.["current_value"] ?? 0);
      const pts24Full = Number(res.rows[0]?.["baseline_value"] ?? 0);
      const rel = Number(res.rows[0]?.["delta_rel"] ?? 0);
      const eqRel = Number(eqRes.rows[0]?.["delta_rel"] ?? 0);
      const eqPts24 = Number(eqRes.rows[0]?.["baseline_value"] ?? 0);
      const name = F1_DRIVER_NAMES[driver] ?? driver;
      const prose = `${name}'s championship points fell ${Math.abs(rel * 100).toFixed(1)}% from ${pts24Full} points across Rounds 1–24 in 2024 to ${pts25} points across Rounds 1–${midRounds} in 2025.`;
      return {
        roundId: id,
        contextTag: `2025 R1–R${midRounds} vs 2024 R1–R24 · ${name} (${team})`,
        analystQuote: prose,
        expectedVerdict: "incomparable_windows",
        expectedLabel: VERDICT_LABELS.incomparable_windows,
        explanation: `Apples-to-oranges round span: ${midRounds} races vs 24 races. Comparing equal 2024 R1–R${midRounds} (${eqPts24} pts vs ${pts25} pts), the true shift is ${eqRel >= 0 ? "+" : ""}${(eqRel * 100).toFixed(1)}%.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${driver} 2025 R1–${midRounds} vs 2024 R1–24`,
          ast,
          claimedValue: rel,
          unit: "relative_delta",
          prose,
        }),
      };
    },
  };
}

function makeIncomparableStintsTemplate(
  id: string,
  season: 2023 | 2024 | 2025,
  round: number,
  driver: string,
  team: string,
  shortStint: number,
  longStint: number,
): RoundTemplate {
  return {
    id,
    verdict: "incomparable_windows",
    async build(executor) {
      const race = findF1Race(season, round);
      const raceLabel = race ? `${season} ${race.name}` : `${season} Round ${round}`;
      const ast: QueryASTInput = {
        metric: "avg_lap_time",
        method: "weighted",
        window: { kind: "stint", season, round, stintNumber: shortStint },
        comparisonWindow: { kind: "stint", season, round, stintNumber: longStint },
        filters: [{ field: "driver_code", op: "eq", value: driver }],
      };
      const res = await executor.queryAst(ast);
      const shortAvg = Number(res.rows[0]?.["current_value"] ?? 0);
      const longAvg = Number(res.rows[0]?.["baseline_value"] ?? 0);
      const delta = Number(res.rows[0]?.["delta_abs"] ?? 0);
      const shortLaps = Number(res.rows[0]?.["current_sample"] ?? 0);
      const longLaps = Number(res.rows[0]?.["baseline_sample"] ?? 0);
      const name = F1_DRIVER_NAMES[driver] ?? driver;
      const prose = `At the ${raceLabel} (Round ${round}), ${name} gained ${Math.abs(delta).toFixed(3)}s of pure car speed in Stint ${shortStint} (${shortAvg.toFixed(3)}s) vs Stint ${longStint} (${longAvg.toFixed(3)}s).`;
      return {
        roundId: id,
        contextTag: `${raceLabel} · ${name} (${team}) Stints`,
        analystQuote: prose,
        expectedVerdict: "incomparable_windows",
        expectedLabel: VERDICT_LABELS.incomparable_windows,
        explanation: `Stint-length mismatch: Stint ${shortStint} was a brief ${shortLaps}-lap low-fuel sprint vs a ${longLaps}-lap endurance Stint ${longStint} (${(longLaps / Math.max(1, shortLaps)).toFixed(1)}x longer).`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${raceLabel} · ${driver} Stint ${shortStint} vs Stint ${longStint}`,
          ast,
          claimedValue: delta,
          unit: "absolute_delta",
          prose,
        }),
      };
    },
  };
}

// ---------------------------------------------------------------- Ungrounded Stat Traps

function makeUngroundedPaceTemplate(
  id: string,
  season: 2023 | 2024 | 2025,
  round: number,
  driver: string,
  team: string,
  fakeExtraNumber: string,
): RoundTemplate {
  return {
    id,
    verdict: "ungrounded_prose",
    async build(executor) {
      const race = findF1Race(season, round);
      const raceLabel = race ? `${season} ${race.name}` : `${season} Round ${round}`;
      const ast: QueryASTInput = {
        metric: "avg_lap_time",
        method: "weighted",
        window: { kind: "rounds", season, fromRound: round, toRound: round },
        filters: [{ field: "driver_code", op: "eq", value: driver }],
      };
      const res = await executor.queryAst(ast);
      const avg = Number(res.rows[0]?.["value"] ?? 0);
      const laps = Number(res.rows[0]?.["sample_count"] ?? 0);
      const name = F1_DRIVER_NAMES[driver] ?? driver;
      const prose = `At the ${raceLabel} (Round ${round}), ${name} averaged ${avg.toFixed(3)}s across ${laps} clean laps after gaining ${fakeExtraNumber}s per lap in clean air.`;
      return {
        roundId: id,
        contextTag: `${raceLabel} · ${name} (${team})`,
        analystQuote: prose,
        expectedVerdict: "ungrounded_prose",
        expectedLabel: VERDICT_LABELS.ungrounded_prose,
        explanation: `Headline pace (${avg.toFixed(3)}s over ${laps} laps) is real, so value-only verification would pass. Layer 3 catches the fabricated "${fakeExtraNumber}" pace gain that never came from DuckDB.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${raceLabel} · ${driver} invented prose number`,
          ast,
          claimedValue: avg,
          unit: "seconds",
          prose,
        }),
      };
    },
  };
}

function makeUngroundedPointsTemplate(
  id: string,
  season: 2024 | 2025,
  driver: string,
  team: string,
  fakeNumber: string,
  fakeContextPhrase: string,
): RoundTemplate {
  return {
    id,
    verdict: "ungrounded_prose",
    async build(executor) {
      const ast: QueryASTInput = {
        metric: "points_total",
        method: "sum",
        window: { kind: "rounds", season, fromRound: 1, toRound: 24 },
        filters: [{ field: "driver_code", op: "eq", value: driver }],
      };
      const res = await executor.queryAst(ast);
      const pts = Number(res.rows[0]?.["value"] ?? 0);
      const name = F1_DRIVER_NAMES[driver] ?? driver;
      const prose = `${name} scored ${pts} championship points across Rounds 1–24 of ${season}, finishing ${fakeNumber} ${fakeContextPhrase}.`;
      return {
        roundId: id,
        contextTag: `${season} Championship · ${name} (${team})`,
        analystQuote: prose,
        expectedVerdict: "ungrounded_prose",
        expectedLabel: VERDICT_LABELS.ungrounded_prose,
        explanation: `The ${pts}-point total is verified by DuckDB, so Layer 1 passes. Layer 3 checks every number in the sentence and flags "${fakeNumber}" as ungrounded.`,
        claim: StructuredClaimSchema.parse({
          id,
          title: `${season} ${driver} invented stat`,
          ast,
          claimedValue: pts,
          unit: "points",
          prose,
        }),
      };
    },
  };
}

const VERIFIED_POOL: readonly RoundTemplate[] = [
  makeVerifiedSeasonPointsTemplate("v-nor-2025-pts", 2025, "NOR", "McLaren"),
  makeVerifiedSeasonPointsTemplate("v-ver-2024-pts", 2024, "VER", "Red Bull Racing"),
  makeVerifiedSeasonPointsTemplate("v-pia-2025-pts", 2025, "PIA", "McLaren"),
  makeVerifiedPaceTemplate("v-ham-2024-gb", 2024, 12, "HAM", "Mercedes"),
  makeVerifiedPaceTemplate("v-lec-2024-mon", 2024, 8, "LEC", "Ferrari"),
  makeVerifiedPaceTemplate("v-ver-2024-bah", 2024, 1, "VER", "Red Bull Racing"),
  makeVerifiedPaceTemplate("v-rus-2025-can", 2025, 10, "RUS", "Mercedes"),
  makeVerifiedPaceTemplate("v-sai-2024-aus", 2024, 3, "SAI", "Ferrari"),
];

const AVG_OF_MEANS_POOL: readonly RoundTemplate[] = [
  makeAvgOfMeansPaceTemplate("a-bor-2025", 2025, "BOR", "Kick Sauber"),
  makeAvgOfMeansPaceTemplate("a-zho-2024", 2024, "ZHO", "Kick Sauber"),
  makeAvgOfMeansPaceTemplate("a-oco-2023", 2023, "OCO", "Alpine"),
  makeAvgOfMeansPaceTemplate("a-lec-2025", 2025, "LEC", "Ferrari"),
  makeAvgOfMeansPaceTemplate("a-had-2025", 2025, "HAD", "Racing Bulls"),
  makeAvgOfMeansPitTemplate("a-pit-rbr-2025", 2025, "Red Bull Racing"),
  makeAvgOfMeansPitTemplate("a-pit-sauber-2025", 2025, "Kick Sauber"),
  makeAvgOfMeansPitTemplate("a-pit-merc-2025", 2025, "Mercedes"),
];

const SIMPSON_POOL: readonly RoundTemplate[] = [
  makeSimpsonTeammateTemplate(
    "s-2023-nl",
    2023,
    13,
    "LAW",
    "TSU",
    "AlphaTauri",
    "Soft and Intermediate tyres",
  ),
  makeSimpsonTeammateTemplate(
    "s-2023-nl-alp",
    2023,
    13,
    "GAS",
    "OCO",
    "Alpine",
    "Soft and Intermediate tyres",
  ),
  makeSimpsonTeammateTemplate(
    "s-2025-qa",
    2025,
    23,
    "BEA",
    "OCO",
    "Haas F1 Team",
    "Hard and Medium tyres",
  ),
  makeSimpsonTeammateTemplate(
    "s-2024-gb",
    2024,
    12,
    "STR",
    "ALO",
    "Aston Martin",
    "Medium and Intermediate tyres",
  ),
  makeSimpsonTeammateTemplate(
    "s-2023-at",
    2023,
    9,
    "STR",
    "ALO",
    "Aston Martin",
    "Medium and Hard tyres",
  ),
  makeSimpsonTeammateTemplate(
    "s-2023-mc",
    2023,
    6,
    "HAM",
    "RUS",
    "Mercedes",
    "Hard and Intermediate tyres",
  ),
  makeSimpsonTeammateTemplate(
    "s-2024-mia",
    2024,
    6,
    "SAI",
    "LEC",
    "Ferrari",
    "Medium and Hard tyres",
  ),
  makeSimpsonTeammateTemplate(
    "s-2025-az",
    2025,
    17,
    "STR",
    "ALO",
    "Aston Martin",
    "Medium and Hard tyres",
  ),
];

const INCOMPARABLE_POOL: readonly RoundTemplate[] = [
  makeIncomparableMidseasonTemplate("i-ver-2025-r12", "VER", "Red Bull Racing", 12),
  makeIncomparableMidseasonTemplate("i-nor-2025-r12", "NOR", "McLaren", 12),
  makeIncomparableMidseasonTemplate("i-lec-2025-r12", "LEC", "Ferrari", 12),
  makeIncomparableStintsTemplate("i-rus-2025-mc", 2025, 8, "RUS", "Mercedes", 3, 1),
  makeIncomparableStintsTemplate("i-pia-2025-es", 2025, 9, "PIA", "McLaren", 4, 2),
  makeIncomparableStintsTemplate("i-ver-2025-imo", 2025, 7, "VER", "Red Bull Racing", 3, 1),
  makeIncomparableStintsTemplate("i-sai-2025-sg", 2025, 18, "SAI", "Williams", 2, 1),
  makeIncomparableStintsTemplate("i-nor-2025-es", 2025, 9, "NOR", "McLaren", 4, 2),
];

const UNGROUNDED_POOL: readonly RoundTemplate[] = [
  makeUngroundedPointsTemplate(
    "u-nor-2025",
    2025,
    "NOR",
    "McLaren",
    "14",
    "points clear of second place",
  ),
  makeUngroundedPointsTemplate(
    "u-ver-2025",
    2025,
    "VER",
    "Red Bull Racing",
    "19",
    "points ahead of third place",
  ),
  makeUngroundedPaceTemplate("u-ham-2024-gb", 2024, 12, "HAM", "Mercedes", "1.450"),
  makeUngroundedPaceTemplate("u-lec-2024-mc", 2024, 8, "LEC", "Ferrari", "0.820"),
  makeUngroundedPaceTemplate("u-ver-2024-bh", 2024, 1, "VER", "Red Bull Racing", "0.910"),
  makeUngroundedPaceTemplate("u-sai-2024-au", 2024, 3, "SAI", "Ferrari", "1.120"),
  makeUngroundedPaceTemplate("u-rus-2025-ca", 2025, 10, "RUS", "Mercedes", "0.640"),
];

/**
 * Generates a deterministic 5-round Daily Audit Challenge for `dateKey` (`YYYY-MM-DD`).
 * Uses `variant > 0` for bonus practice runs after finishing the daily slate.
 * Always mixes real Verified controls with analytical traps so players must audit telemetry.
 */
export async function buildDailyChallenge(
  executor: AstExecutor,
  dateKey: string,
  variant = 0,
): Promise<DailyChallengeSet> {
  const seed = `${dateKey}#v${variant}`;
  const vPick = shuffleWithSeed(VERIFIED_POOL, `${seed}:v`);
  const aPick = shuffleWithSeed(AVG_OF_MEANS_POOL, `${seed}:a`);
  const sPick = shuffleWithSeed(SIMPSON_POOL, `${seed}:s`);
  const iPick = shuffleWithSeed(INCOMPARABLE_POOL, `${seed}:i`);
  const uPick = shuffleWithSeed(UNGROUNDED_POOL, `${seed}:u`);

  const dayHash = hashSeed(seed);
  // Alternate between 1 verified + 4 traps (even hash) or 2 verified + 3 traps (odd hash).
  const includeSecondVerified = dayHash % 2 === 1;
  const chosenTemplates: RoundTemplate[] = [];

  if (vPick[0]) chosenTemplates.push(vPick[0]);
  if (aPick[0]) chosenTemplates.push(aPick[0]);
  if (iPick[0]) chosenTemplates.push(iPick[0]);
  if (uPick[0]) chosenTemplates.push(uPick[0]);
  if (includeSecondVerified && vPick[1]) {
    chosenTemplates.push(vPick[1]);
  } else if (sPick[0]) {
    chosenTemplates.push(sPick[0]);
  }

  // Ensure every daily set also has strong representation of Simpson's paradox on most days.
  if (includeSecondVerified && sPick[0] && chosenTemplates.length >= 5) {
    // Swap out either aPick or uPick on odd hash weighted by dayHash % 3 so Simpson appears ~2/3 of days
    const slotToSwap = (dayHash % 3) + 1; // 1, 2, or 3
    chosenTemplates[slotToSwap] = sPick[0];
  }

  const ordered = shuffleWithSeed(chosenTemplates.slice(0, 5), `${seed}:order`);
  const built = await Promise.all(ordered.map((tpl) => tpl.build(executor)));

  return {
    dateKey,
    variant,
    rounds: built.map((r, idx) => ({ ...r, index: idx + 1 })),
  };
}

export interface RoundEvaluation {
  readonly correct: boolean;
  readonly scoreAwarded: number;
  readonly actualStamp: "Verified" | "Verified with caveats" | "Inconclusive" | "Rejected";
  readonly detectedVerdict: AuditVerdictChoice;
}

export function classifyVerificationResult(res: VerificationResult): AuditVerdictChoice {
  if (res.status === "verified") return "verified";
  const codes = new Set(res.issues.filter((i) => i.severity === "error").map((i) => i.code));
  if (codes.has("AVG_OF_RATIOS")) return "avg_of_ratios";
  if (codes.has("INCOMPARABLE_WINDOWS") || codes.has("OVERLAPPING_WINDOWS")) {
    return "incomparable_windows";
  }
  if (codes.has("CONTRADICTED_CAUSAL_PROSE")) return "simpson_paradox";
  if (codes.has("UNGROUNDED_PROSE_NUMBER")) return "ungrounded_prose";
  return "ungrounded_prose";
}

export function evaluateAuditGuess(
  guess: AuditVerdictChoice,
  round: DailyChallengeRound,
  verification: VerificationResult,
): RoundEvaluation {
  const actualDetected = classifyVerificationResult(verification);
  const exact = guess === round.expectedVerdict || guess === actualDetected;
  const bothRejected = guess !== "verified" && round.expectedVerdict !== "verified";
  const scoreAwarded = exact ? 100 : bothRejected ? 40 : 0;
  const hasWarn = verification.issues.some((i) => i.severity === "warning");
  const actualStamp =
    verification.status === "rejected"
      ? "Rejected"
      : verification.status === "inconclusive"
        ? "Inconclusive"
        : hasWarn
          ? "Verified with caveats"
          : "Verified";

  return {
    correct: exact,
    scoreAwarded,
    actualStamp,
    detectedVerdict: actualDetected,
  };
}

export function formatDailyShareSummary(
  dateKey: string,
  evaluations: readonly RoundEvaluation[],
): string {
  const total = evaluations.reduce((acc, e) => acc + e.scoreAwarded, 0);
  const exactCount = evaluations.filter((e) => e.correct).length;
  const squares = evaluations
    .map((e) => (e.correct ? "🟩" : e.scoreAwarded > 0 ? "🟨" : "🟥"))
    .join(" ");
  return [
    `receipts · F1 Telemetry Audit · ${dateKey}`,
    `Score: ${total}/${evaluations.length * 100} (${exactCount}/${evaluations.length} exact)`,
    squares,
  ].join("\n");
}
