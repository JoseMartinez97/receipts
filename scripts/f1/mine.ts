import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const DATA_DIR = join(REPO_ROOT, "data", "f1");
const ENGINE_PKG = join(REPO_ROOT, "packages", "engine", "package.json");

// Resolve DuckDB-WASM from @receipts/engine without modifying workspace packages.
const requireFromEngine = createRequire(ENGINE_PKG);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const duckdb = requireFromEngine(
  "@duckdb/duckdb-wasm/blocking",
) as typeof import("@duckdb/duckdb-wasm/blocking");

type SqlRow = Record<string, unknown>;

interface SimpsonSegment {
  compound: string;
  driverALaps: number;
  driverAAvgS: number;
  driverBLaps: number;
  driverBAvgS: number;
  advantageS: number;
}

interface F1Puzzle {
  id: string;
  type: "SIMPSON_PARADOX" | "AVG_OF_RATIOS" | "INCOMPARABLE_WINDOWS" | "UNGROUNDED_PROSE_NUMBER";
  subtype: string;
  season: number | string;
  race: string;
  drivers: string[];
  team: string;
  sql: string;
  numbers: Record<string, unknown>;
  liarProse: string;
  truthProse: string;
}

function num(val: unknown): number {
  if (typeof val === "number") return val;
  if (typeof val === "bigint") return Number(val);
  return Number(val ?? 0);
}

function str(val: unknown): string {
  return String(val ?? "");
}

function round(val: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function queryRows(
  conn: ReturnType<Awaited<ReturnType<typeof duckdb.createDuckDB>>["connect"]>,
  sql: string,
): SqlRow[] {
  return conn
    .query(sql)
    .toArray()
    .map((row) => row.toJSON() as SqlRow);
}

function getDriverFullNameMap(
  conn: ReturnType<Awaited<ReturnType<typeof duckdb.createDuckDB>>["connect"]>,
): Map<string, string> {
  const rows = queryRows(
    conn,
    "SELECT driver_code, ANY_VALUE(first_name || ' ' || last_name) AS name FROM drivers GROUP BY driver_code",
  );
  const map = new Map<string, string>();
  for (const r of rows) {
    const code = str(r["driver_code"]);
    const name = str(r["name"]).trim();
    if (code && name) map.set(code, name);
  }
  return map;
}

function mineRaceTeammateSimpson(
  conn: ReturnType<Awaited<ReturnType<typeof duckdb.createDuckDB>>["connect"]>,
  nameMap: Map<string, string>,
): F1Puzzle[] {
  const sqlBase = `
WITH seg AS (
  SELECT l.session_key, CAST(l.season AS INTEGER) AS season, CAST(l.round_number AS INTEGER) AS round_number,
    r.meeting_name, l.circuit_short_name, l.team_name, l.driver_code, l.compound,
    CAST(COUNT(*) AS INTEGER) AS n_laps, CAST(AVG(l.lap_duration_s) AS DOUBLE) AS avg_s
  FROM laps l
  JOIN races r ON r.session_key = l.session_key
  WHERE l.compound NOT IN ('UNKNOWN')
  GROUP BY ALL
  HAVING COUNT(*) >= 3
),
overall AS (
  SELECT session_key, team_name, driver_code,
    CAST(COUNT(*) AS INTEGER) AS total_laps,
    CAST(AVG(lap_duration_s) AS DOUBLE) AS overall_avg_s
  FROM laps
  WHERE compound NOT IN ('UNKNOWN')
  GROUP BY ALL
)
SELECT
  CAST(a.session_key AS INTEGER) AS session_key,
  a.season,
  a.round_number,
  a.meeting_name,
  a.circuit_short_name,
  a.team_name,
  a.driver_code AS driver_a,
  b.driver_code AS driver_b,
  CAST(MIN(b.avg_s - a.avg_s) AS DOUBLE) AS min_seg_adv_s,
  CAST(oa.overall_avg_s - ob.overall_avg_s AS DOUBLE) AS overall_slower_s,
  oa.overall_avg_s AS a_overall_s,
  ob.overall_avg_s AS b_overall_s,
  oa.total_laps AS a_total_laps,
  ob.total_laps AS b_total_laps
FROM seg a
JOIN seg b
  ON a.session_key = b.session_key
 AND a.team_name = b.team_name
 AND a.compound = b.compound
 AND a.driver_code != b.driver_code
JOIN overall oa ON oa.session_key = a.session_key AND oa.driver_code = a.driver_code
JOIN overall ob ON ob.session_key = b.session_key AND ob.driver_code = b.driver_code
GROUP BY ALL
HAVING COUNT(*) >= 2
   AND MIN(b.avg_s - a.avg_s) >= 0.03
   AND (oa.overall_avg_s - ob.overall_avg_s) >= 0.03
ORDER BY min_seg_adv_s DESC, overall_slower_s DESC;`;

  const candidates = queryRows(conn, sqlBase);
  const puzzles: F1Puzzle[] = [];

  for (const row of candidates) {
    const sk = num(row["session_key"]);
    const season = num(row["season"]);
    const roundNum = num(row["round_number"]);
    const raceName = `${season} ${str(row["meeting_name"])} (${str(row["circuit_short_name"])})`;
    const team = str(row["team_name"]);
    const driverA = str(row["driver_a"]);
    const driverB = str(row["driver_b"]);
    const fullA = nameMap.get(driverA) ?? driverA;
    const fullB = nameMap.get(driverB) ?? driverB;

    const segRows = queryRows(
      conn,
      `SELECT a.compound,
        CAST(a.n_laps AS INTEGER) AS a_laps, CAST(a.avg_s AS DOUBLE) AS a_avg,
        CAST(b.n_laps AS INTEGER) AS b_laps, CAST(b.avg_s AS DOUBLE) AS b_avg
      FROM (
        SELECT compound, COUNT(*) AS n_laps, AVG(lap_duration_s) AS avg_s
        FROM laps WHERE session_key = ${sk} AND driver_code = '${driverA}' AND compound != 'UNKNOWN'
        GROUP BY compound HAVING COUNT(*) >= 3
      ) a
      JOIN (
        SELECT compound, COUNT(*) AS n_laps, AVG(lap_duration_s) AS avg_s
        FROM laps WHERE session_key = ${sk} AND driver_code = '${driverB}' AND compound != 'UNKNOWN'
        GROUP BY compound HAVING COUNT(*) >= 3
      ) b ON a.compound = b.compound
      ORDER BY a.compound;`,
    );

    const segments: SimpsonSegment[] = segRows.map((s) => {
      const aAvg = round(num(s["a_avg"]), 3);
      const bAvg = round(num(s["b_avg"]), 3);
      return {
        compound: str(s["compound"]),
        driverALaps: num(s["a_laps"]),
        driverAAvgS: aAvg,
        driverBLaps: num(s["b_laps"]),
        driverBAvgS: bAvg,
        advantageS: round(bAvg - aAvg, 3),
      };
    });

    const aOvr = round(num(row["a_overall_s"]), 3);
    const bOvr = round(num(row["b_overall_s"]), 3);
    const aTot = num(row["a_total_laps"]);
    const bTot = num(row["b_total_laps"]);
    const ovrDiff = round(num(row["overall_slower_s"]), 3);
    const minAdv = round(num(row["min_seg_adv_s"]), 3);

    const segSummary = segments
      .map(
        (s) =>
          `${s.compound}: ${driverA} ${s.driverAAvgS.toFixed(3)}s (${s.driverALaps} laps) vs ${driverB} ${s.driverBAvgS.toFixed(3)}s (${s.driverBLaps} laps)`,
      )
      .join("; ");

    const proofSql = `SELECT driver_code, compound, COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE session_key = ${sk} AND driver_code IN ('${driverA}', '${driverB}') AND compound != 'UNKNOWN' GROUP BY GROUPING SETS ((driver_code, compound), (driver_code)) ORDER BY driver_code, compound NULLS LAST;`;

    puzzles.push({
      id: `simpson-tm-${season}-r${roundNum}-${driverA.toLowerCase()}-${driverB.toLowerCase()}`,
      type: "SIMPSON_PARADOX",
      subtype: "race_teammate_compound",
      season,
      race: raceName,
      drivers: [driverA, driverB],
      team,
      sql: proofSql,
      numbers: {
        sessionKey: sk,
        round: roundNum,
        driverA,
        driverB,
        driverAOverallAvgS: aOvr,
        driverBOverallAvgS: bOvr,
        driverATotalLaps: aTot,
        driverBTotalLaps: bTot,
        overallSlowerS: ovrDiff,
        minSegmentAdvantageS: minAdv,
        segments,
      },
      liarProse: `In the ${season} ${str(row["meeting_name"])}, ${fullB} was genuinely faster on track than ${team} teammate ${fullA}, averaging ${bOvr.toFixed(3)}s vs ${aOvr.toFixed(3)}s (${ovrDiff.toFixed(3)}s quicker overall).`,
      truthProse: `Simpson's paradox via tyre stint mix: ${fullA} was faster than ${fullB} on EVERY shared compound by at least ${minAdv.toFixed(3)}s (${segSummary}), yet trailed by ${ovrDiff.toFixed(3)}s in the overall average (${aOvr.toFixed(3)}s vs ${bOvr.toFixed(3)}s) only because ${driverA} logged more laps on the slower compound.`,
    });
  }

  return puzzles;
}

function mineConstructorSimpson(
  conn: ReturnType<Awaited<ReturnType<typeof duckdb.createDuckDB>>["connect"]>,
): F1Puzzle[] {
  const rows = queryRows(
    conn,
    `
WITH seg AS (
  SELECT l.session_key, CAST(l.season AS INTEGER) AS season, CAST(l.round_number AS INTEGER) AS round_number,
    r.meeting_name, l.circuit_short_name, l.team_name, l.compound,
    CAST(COUNT(*) AS INTEGER) AS n_laps, CAST(AVG(l.lap_duration_s) AS DOUBLE) AS avg_s
  FROM laps l JOIN races r ON r.session_key = l.session_key
  WHERE l.compound NOT IN ('UNKNOWN') GROUP BY ALL HAVING COUNT(*) >= 8
),
ovr AS (
  SELECT session_key, team_name, CAST(COUNT(*) AS INTEGER) AS total_laps,
    CAST(AVG(lap_duration_s) AS DOUBLE) AS ovr_s, CAST(COUNT(DISTINCT compound) AS INTEGER) AS cmpds
  FROM laps WHERE compound NOT IN ('UNKNOWN') GROUP BY ALL
)
SELECT CAST(a.session_key AS INTEGER) AS session_key, a.season, a.round_number, a.meeting_name,
  a.circuit_short_name, a.team_name AS team_a, b.team_name AS team_b,
  CAST(MIN(b.avg_s - a.avg_s) AS DOUBLE) AS min_seg_adv_s,
  CAST(oa.ovr_s - ob.ovr_s AS DOUBLE) AS overall_slower_s,
  oa.ovr_s AS a_ovr_s, ob.ovr_s AS b_ovr_s, oa.total_laps AS a_laps, ob.total_laps AS b_laps
FROM seg a
JOIN seg b ON a.session_key = b.session_key AND a.compound = b.compound AND a.team_name != b.team_name
JOIN ovr oa ON oa.session_key = a.session_key AND oa.team_name = a.team_name
JOIN ovr ob ON ob.session_key = b.session_key AND ob.team_name = b.team_name
GROUP BY ALL
HAVING COUNT(*) >= 2 AND oa.cmpds = COUNT(*) AND ob.cmpds = COUNT(*)
   AND MIN(b.avg_s - a.avg_s) >= 0.05 AND (oa.ovr_s - ob.ovr_s) >= 0.05
ORDER BY min_seg_adv_s DESC;`,
  );

  const puzzles: F1Puzzle[] = [];
  for (const row of rows) {
    const sk = num(row["session_key"]);
    const season = num(row["season"]);
    const roundNum = num(row["round_number"]);
    const teamA = str(row["team_a"]);
    const teamB = str(row["team_b"]);
    const raceName = `${season} ${str(row["meeting_name"])} (${str(row["circuit_short_name"])})`;
    const aOvr = round(num(row["a_ovr_s"]), 3);
    const bOvr = round(num(row["b_ovr_s"]), 3);
    const ovrDiff = round(num(row["overall_slower_s"]), 3);
    const minAdv = round(num(row["min_seg_adv_s"]), 3);

    const segRows = queryRows(
      conn,
      `SELECT a.compound,
        CAST(a.n_laps AS INTEGER) AS a_laps, CAST(a.avg_s AS DOUBLE) AS a_avg,
        CAST(b.n_laps AS INTEGER) AS b_laps, CAST(b.avg_s AS DOUBLE) AS b_avg
      FROM (SELECT compound, COUNT(*) AS n_laps, AVG(lap_duration_s) AS avg_s FROM laps WHERE session_key=${sk} AND team_name='${teamA.replaceAll("'", "''")}' GROUP BY compound) a
      JOIN (SELECT compound, COUNT(*) AS n_laps, AVG(lap_duration_s) AS avg_s FROM laps WHERE session_key=${sk} AND team_name='${teamB.replaceAll("'", "''")}' GROUP BY compound) b
        ON a.compound = b.compound ORDER BY a.compound;`,
    );

    const segments: SimpsonSegment[] = segRows.map((s) => {
      const aAvg = round(num(s["a_avg"]), 3);
      const bAvg = round(num(s["b_avg"]), 3);
      return {
        compound: str(s["compound"]),
        driverALaps: num(s["a_laps"]),
        driverAAvgS: aAvg,
        driverBLaps: num(s["b_laps"]),
        driverBAvgS: bAvg,
        advantageS: round(bAvg - aAvg, 3),
      };
    });

    const segSummary = segments
      .map(
        (s) =>
          `${s.compound}: ${teamA} ${s.driverAAvgS.toFixed(3)}s (${s.driverALaps} laps) vs ${teamB} ${s.driverBAvgS.toFixed(3)}s (${s.driverBLaps} laps)`,
      )
      .join("; ");

    puzzles.push({
      id: `simpson-tmc-${season}-r${roundNum}-${teamA.toLowerCase().replaceAll(/\s+/g, "-")}-${teamB.toLowerCase().replaceAll(/\s+/g, "-")}`,
      type: "SIMPSON_PARADOX",
      subtype: "race_constructor_compound",
      season,
      race: raceName,
      drivers: [`${teamA} (both cars)`, `${teamB} (both cars)`],
      team: `${teamA} vs ${teamB}`,
      sql: `SELECT team_name, compound, COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE session_key = ${sk} AND team_name IN ('${teamA.replaceAll("'", "''")}', '${teamB.replaceAll("'", "''")}') AND compound != 'UNKNOWN' GROUP BY GROUPING SETS ((team_name, compound), (team_name)) ORDER BY team_name, compound NULLS LAST;`,
      numbers: {
        sessionKey: sk,
        round: roundNum,
        teamA,
        teamB,
        teamAOverallAvgS: aOvr,
        teamBOverallAvgS: bOvr,
        teamALaps: num(row["a_laps"]),
        teamBLaps: num(row["b_laps"]),
        overallSlowerS: ovrDiff,
        minSegmentAdvantageS: minAdv,
        segments,
      },
      liarProse: `At the ${season} ${str(row["meeting_name"])}, ${teamB} had clear race pace over ${teamA}, averaging ${bOvr.toFixed(3)}s vs ${aOvr.toFixed(3)}s (${ovrDiff.toFixed(3)}s faster overall).`,
      truthProse: `Constructor Simpson's paradox: ${teamA} outperformed ${teamB} on EVERY compound by at least ${minAdv.toFixed(3)}s (${segSummary}), yet looked ${ovrDiff.toFixed(3)}s slower overall (${aOvr.toFixed(3)}s vs ${bOvr.toFixed(3)}s) because ${teamA} ran proportionally more laps on the slower compound.`,
    });
  }

  return puzzles;
}

function mineAvgOfMeans(
  conn: ReturnType<Awaited<ReturnType<typeof duckdb.createDuckDB>>["connect"]>,
  nameMap: Map<string, string>,
): { puzzles: F1Puzzle[]; counts: { driverPace: number; teamPace: number; teamPitLane: number } } {
  const paceRowsAll = queryRows(
    conn,
    `
WITH per_race AS (
  SELECT CAST(season AS INTEGER) AS season, driver_code, ANY_VALUE(team_name) AS team_name,
    session_key, CAST(COUNT(*) AS INTEGER) AS n_laps, CAST(AVG(lap_duration_s) AS DOUBLE) AS race_mean
  FROM laps GROUP BY season, driver_code, session_key
)
SELECT season, driver_code, ANY_VALUE(team_name) AS team_name,
  CAST(COUNT(*) AS INTEGER) AS races_count,
  CAST(SUM(n_laps) AS INTEGER) AS total_laps,
  CAST(SUM(race_mean * n_laps) / SUM(n_laps) AS DOUBLE) AS weighted_mean_s,
  CAST(AVG(race_mean) AS DOUBLE) AS avg_of_race_means_s,
  CAST(ABS(AVG(race_mean) - SUM(race_mean * n_laps) / SUM(n_laps)) AS DOUBLE) AS abs_diff_s
FROM per_race
GROUP BY season, driver_code
HAVING COUNT(*) >= 5 AND ABS(AVG(race_mean) - SUM(race_mean * n_laps) / SUM(n_laps)) >= 0.15
ORDER BY abs_diff_s DESC;`,
  );

  const teamPaceCountRow = queryRows(
    conn,
    `
WITH per_race AS (
  SELECT season, team_name, session_key, COUNT(*) AS n_laps, AVG(lap_duration_s) AS race_mean
  FROM laps GROUP BY season, team_name, session_key
)
SELECT CAST(COUNT(*) AS INTEGER) AS cnt FROM (
  SELECT season, team_name FROM per_race
  GROUP BY season, team_name
  HAVING COUNT(*) >= 5 AND ABS(AVG(race_mean) - SUM(race_mean * n_laps) / SUM(n_laps)) >= 0.15
);`,
  );

  const pitRowsAll = queryRows(
    conn,
    `
WITH per_race AS (
  SELECT CAST(season AS INTEGER) AS season, team_name, session_key,
    CAST(COUNT(*) AS INTEGER) AS n_stops, CAST(AVG(lane_duration_s) AS DOUBLE) AS race_mean
  FROM pit_stops
  WHERE lane_duration_s BETWEEN 15 AND 45
  GROUP BY season, team_name, session_key
)
SELECT season, team_name,
  CAST(COUNT(*) AS INTEGER) AS races_count,
  CAST(SUM(n_stops) AS INTEGER) AS total_stops,
  CAST(SUM(race_mean * n_stops) / SUM(n_stops) AS DOUBLE) AS weighted_mean_s,
  CAST(AVG(race_mean) AS DOUBLE) AS avg_of_race_means_s,
  CAST(ABS(AVG(race_mean) - SUM(race_mean * n_stops) / SUM(n_stops)) AS DOUBLE) AS abs_diff_s
FROM per_race
GROUP BY season, team_name
HAVING COUNT(*) >= 5 AND ABS(AVG(race_mean) - SUM(race_mean * n_stops) / SUM(n_stops)) >= 0.10
ORDER BY abs_diff_s DESC;`,
  );

  const puzzles: F1Puzzle[] = [];

  for (const r of paceRowsAll.slice(0, 20)) {
    const season = num(r["season"]);
    const code = str(r["driver_code"]);
    const fullName = nameMap.get(code) ?? code;
    const team = str(r["team_name"]);
    const weighted = round(num(r["weighted_mean_s"]), 3);
    const unweighted = round(num(r["avg_of_race_means_s"]), 3);
    const diff = round(num(r["abs_diff_s"]), 3);
    const racesCount = num(r["races_count"]);
    const totalLaps = num(r["total_laps"]);

    puzzles.push({
      id: `avg-means-pace-${season}-${code.toLowerCase()}`,
      type: "AVG_OF_RATIOS",
      subtype: "driver_season_pace_mean_of_means",
      season,
      race: `Full ${season} Season (${racesCount} races)`,
      drivers: [code],
      team,
      sql: `WITH per_race AS (SELECT session_key, COUNT(*)::INT AS laps, AVG(lap_duration_s) AS race_mean FROM laps WHERE season = ${season} AND driver_code = '${code}' GROUP BY session_key) SELECT ROUND(SUM(race_mean * laps) / SUM(laps), 3) AS weighted_mean_s, ROUND(AVG(race_mean), 3) AS avg_of_race_means_s, SUM(laps)::INT AS total_laps, COUNT(*)::INT AS races FROM per_race;`,
      numbers: {
        racesCount,
        totalLaps,
        weightedMeanS: weighted,
        avgOfRaceMeansS: unweighted,
        absDiffS: diff,
      },
      liarProse: `Across the ${season} season, ${fullName}'s average green-flag race lap time was ${unweighted.toFixed(3)}s.`,
      truthProse: `Mean-of-means error (+${diff.toFixed(3)}s bias): ${unweighted.toFixed(3)}s is the unweighted average of ${racesCount} per-race means (giving short DNFs at long slow circuits equal weight to 70-lap races). Across all ${totalLaps} clean laps weighted properly, ${code}'s true average is ${weighted.toFixed(3)}s.`,
    });
  }

  for (const r of pitRowsAll.slice(0, 12)) {
    const season = num(r["season"]);
    const team = str(r["team_name"]);
    const weighted = round(num(r["weighted_mean_s"]), 3);
    const unweighted = round(num(r["avg_of_race_means_s"]), 3);
    const diff = round(num(r["abs_diff_s"]), 3);
    const racesCount = num(r["races_count"]);
    const totalStops = num(r["total_stops"]);
    const slug = team.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");

    puzzles.push({
      id: `avg-means-pit-${season}-${slug}`,
      type: "AVG_OF_RATIOS",
      subtype: "team_pit_lane_mean_of_means",
      season,
      race: `Full ${season} Season (${racesCount} races with clean stops)`,
      drivers: [`${team} crew`],
      team,
      sql: `WITH per_race AS (SELECT session_key, COUNT(*)::INT AS stops, AVG(lane_duration_s) AS race_mean FROM pit_stops WHERE season = ${season} AND team_name = '${team.replaceAll("'", "''")}' AND lane_duration_s BETWEEN 15 AND 45 GROUP BY session_key) SELECT ROUND(SUM(race_mean * stops) / SUM(stops), 3) AS weighted_mean_s, ROUND(AVG(race_mean), 3) AS avg_of_race_means_s, SUM(stops)::INT AS total_stops, COUNT(*)::INT AS races FROM per_race;`,
      numbers: {
        racesCount,
        totalStops,
        weightedMeanS: weighted,
        avgOfRaceMeansS: unweighted,
        absDiffS: diff,
      },
      liarProse: `In ${season}, ${team} averaged ${unweighted.toFixed(3)}s per pit-lane transit across the races.`,
      truthProse: `Mean-of-means error (${diff.toFixed(3)}s distortion): averaging ${racesCount} per-race pit means yields ${unweighted.toFixed(3)}s because 1-stop long pit-lane circuits (e.g. Imola/Silverstone) carry equal weight to 3-stop normal circuits. Weighted across all ${totalStops} clean stops, ${team}'s true mean pit-lane time is ${weighted.toFixed(3)}s.`,
    });
  }

  return {
    puzzles,
    counts: {
      driverPace: paceRowsAll.length,
      teamPace: num(teamPaceCountRow[0]?.["cnt"]),
      teamPitLane: pitRowsAll.length,
    },
  };
}

function mineIncomparableWindows(
  conn: ReturnType<Awaited<ReturnType<typeof duckdb.createDuckDB>>["connect"]>,
  nameMap: Map<string, string>,
): { puzzles: F1Puzzle[]; counts: { midSeasonVsFull: number; unequalStints: number } } {
  // Use clean 2024 vs 2025 results (zero OpenF1 points bugs) for mid-season R1-R12 vs full prior season 24 rounds.
  const ptsRows = queryRows(
    conn,
    `
WITH full_2024 AS (
  SELECT driver_code, ANY_VALUE(team_name) AS team_2024,
    CAST(SUM(points) AS DOUBLE) AS pts_2024_full,
    CAST(COUNT(DISTINCT round_number) AS INTEGER) AS rounds_2024
  FROM results WHERE season = 2024 GROUP BY driver_code
),
r12_2024 AS (
  SELECT driver_code, CAST(SUM(points) AS DOUBLE) AS pts_2024_r12
  FROM results WHERE season = 2024 AND round_number <= 12 GROUP BY driver_code
),
r12_2025 AS (
  SELECT driver_code, ANY_VALUE(team_name) AS team_2025,
    CAST(SUM(points) AS DOUBLE) AS pts_2025_r12,
    CAST(COUNT(DISTINCT round_number) AS INTEGER) AS rounds_2025_r12
  FROM results WHERE season = 2025 AND round_number <= 12 GROUP BY driver_code
)
SELECT c.driver_code, p.team_2024, c.team_2025,
  p.pts_2024_full, p.rounds_2024, e.pts_2024_r12,
  c.pts_2025_r12, c.rounds_2025_r12
FROM full_2024 p
JOIN r12_2024 e ON e.driver_code = p.driver_code
JOIN r12_2025 c ON c.driver_code = p.driver_code
WHERE p.pts_2024_full >= 40 AND c.pts_2025_r12 > 0
ORDER BY p.pts_2024_full DESC;`,
  );

  const stintRows = queryRows(
    conn,
    `
WITH st AS (
  SELECT CAST(l.session_key AS INTEGER) AS session_key,
    CAST(l.season AS INTEGER) AS season,
    CAST(l.round_number AS INTEGER) AS round_number,
    r.meeting_name, l.circuit_short_name, l.team_name, l.driver_code,
    CAST(l.stint_number AS INTEGER) AS stint_number,
    l.compound,
    CAST(COUNT(*) AS INTEGER) AS clean_laps,
    CAST(AVG(l.lap_duration_s) AS DOUBLE) AS avg_s
  FROM laps l JOIN races r ON r.session_key = l.session_key
  WHERE l.weather = 'dry' AND l.compound NOT IN ('UNKNOWN', 'INTERMEDIATE', 'WET')
  GROUP BY ALL HAVING COUNT(*) >= 5
)
SELECT a.session_key, a.season, a.round_number, a.meeting_name, a.circuit_short_name,
  a.driver_code, a.team_name,
  a.stint_number AS short_stint, a.compound AS short_compound, a.clean_laps AS short_laps, a.avg_s AS short_avg_s,
  b.stint_number AS long_stint, b.compound AS long_compound, b.clean_laps AS long_laps, b.avg_s AS long_avg_s,
  CAST(b.avg_s - a.avg_s AS DOUBLE) AS gap_s
FROM st a
JOIN st b ON a.session_key = b.session_key AND a.driver_code = b.driver_code AND a.stint_number > b.stint_number
WHERE a.clean_laps <= 10 AND b.clean_laps >= 25 AND (b.avg_s - a.avg_s) >= 1.5
ORDER BY gap_s DESC;`,
  );

  const puzzles: F1Puzzle[] = [];

  for (const r of ptsRows) {
    const code = str(r["driver_code"]);
    const fullName = nameMap.get(code) ?? code;
    const pts24Full = round(num(r["pts_2024_full"]), 1);
    const pts24R12 = round(num(r["pts_2024_r12"]), 1);
    const pts25R12 = round(num(r["pts_2025_r12"]), 1);
    const pctVsFull = round(((pts25R12 - pts24Full) / pts24Full) * 100, 1);
    const pctVsEqual = round(((pts25R12 - pts24R12) / pts24R12) * 100, 1);

    puzzles.push({
      id: `incomp-midseason-2025-vs-2024-${code.toLowerCase()}`,
      type: "INCOMPARABLE_WINDOWS",
      subtype: "midseason_vs_full_prior_season_points",
      season: "2024 vs 2025",
      race: "2025 R1–R12 vs 2024 Full Season (24 rounds)",
      drivers: [code],
      team: str(r["team_2025"]),
      sql: `SELECT season, CASE WHEN season=2025 THEN 'R1-R12 (12 rounds)' ELSE 'Full season (24 rounds)' END AS window, SUM(points)::DOUBLE AS total_points, ROUND(SUM(points) / COUNT(DISTINCT round_number), 2) AS pts_per_round FROM results WHERE driver_code = '${code}' AND ((season = 2024) OR (season = 2025 AND round_number <= 12)) GROUP BY season ORDER BY season;`,
      numbers: {
        driverCode: code,
        pts2024Full24Rounds: pts24Full,
        pts2025Midseason12Rounds: pts25R12,
        naiveDeltaPct: pctVsFull,
        pts2024Equal12Rounds: pts24R12,
        equalWindowDeltaPct: pctVsEqual,
        ptsPerRound2024: round(pts24Full / 24, 2),
        ptsPerRound2025R12: round(pts25R12 / 12, 2),
      },
      liarProse: `${fullName}'s championship scoring dropped by ${Math.abs(pctVsFull).toFixed(1)}% from ${pts24Full} points in 2024 to just ${pts25R12} points in 2025.`,
      truthProse: `Incomparable windows (12 rounds vs 24 rounds): comparing 2025 Rounds 1–12 (${pts25R12} pts, ${round(pts25R12 / 12, 2)} pts/round) against all 24 rounds of 2024 (${pts24Full} pts, ${round(pts24Full / 24, 2)} pts/round) mixes half a season with a full one. On a like-for-like R1–R12 basis (${pts25R12} vs ${pts24R12} pts), the change was ${pctVsEqual >= 0 ? "+" : ""}${pctVsEqual.toFixed(1)}%.`,
    });
  }

  for (const r of stintRows.slice(0, 15)) {
    const sk = num(r["session_key"]);
    const season = num(r["season"]);
    const roundNum = num(r["round_number"]);
    const code = str(r["driver_code"]);
    const fullName = nameMap.get(code) ?? code;
    const team = str(r["team_name"]);
    const raceName = `${season} ${str(r["meeting_name"])} (${str(r["circuit_short_name"])})`;
    const sShort = num(r["short_stint"]);
    const cShort = str(r["short_compound"]);
    const nShort = num(r["short_laps"]);
    const avgShort = round(num(r["short_avg_s"]), 3);
    const sLong = num(r["long_stint"]);
    const cLong = str(r["long_compound"]);
    const nLong = num(r["long_laps"]);
    const avgLong = round(num(r["long_avg_s"]), 3);
    const gap = round(num(r["gap_s"]), 3);

    puzzles.push({
      id: `incomp-stint-${season}-r${roundNum}-${code.toLowerCase()}-s${sShort}-vs-s${sLong}`,
      type: "INCOMPARABLE_WINDOWS",
      subtype: "unequal_stint_lengths",
      season,
      race: raceName,
      drivers: [code],
      team,
      sql: `SELECT stint_number, compound, COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE session_key = ${sk} AND driver_code = '${code}' AND stint_number IN (${sLong}, ${sShort}) GROUP BY stint_number, compound ORDER BY stint_number;`,
      numbers: {
        sessionKey: sk,
        round: roundNum,
        shortStint: sShort,
        shortCompound: cShort,
        shortCleanLaps: nShort,
        shortAvgS: avgShort,
        longStint: sLong,
        longCompound: cLong,
        longCleanLaps: nLong,
        longAvgS: avgLong,
        gapS: gap,
        lengthRatio: round(nLong / nShort, 1),
      },
      liarProse: `At the ${season} ${str(r["meeting_name"])}, ${fullName} unlocked ${gap.toFixed(3)}s of pure setup pace in Stint ${sShort} (${avgShort.toFixed(3)}s on ${cShort}) compared to Stint ${sLong} (${avgLong.toFixed(3)}s on ${cLong}).`,
      truthProse: `Incomparable stint windows (${nShort} laps vs ${nLong} laps): Stint ${sShort} was a ${nShort}-lap low-fuel late push, while Stint ${sLong} stretched ${nLong} laps (${round(nLong / nShort, 1)}x longer) on heavier fuel and worn tyres.`,
    });
  }

  return {
    puzzles,
    counts: {
      midSeasonVsFull: ptsRows.length,
      unequalStints: stintRows.length,
    },
  };
}

function mineUngroundedBaseFacts(
  conn: ReturnType<Awaited<ReturnType<typeof duckdb.createDuckDB>>["connect"]>,
): F1Puzzle[] {
  interface FactSpec {
    id: string;
    season: number | string;
    race: string;
    drivers: string[];
    team: string;
    sql: string;
    build: (row: SqlRow) => {
      numbers: Record<string, unknown>;
      liarProse: string;
      truthProse: string;
    };
  }

  const specs: FactSpec[] = [
    {
      id: "fact-nor-2025-title-points",
      season: 2025,
      race: "Full 2025 Season (24 rounds)",
      drivers: ["NOR"],
      team: "McLaren",
      sql: "SELECT SUM(points)::DOUBLE AS total_points, COUNT(*) FILTER (WHERE position = 1 AND session_name = 'Race')::INT AS gp_wins FROM results WHERE season = 2025 AND driver_code = 'NOR';",
      build: (row) => {
        const pts = round(num(row["total_points"]), 1);
        const wins = num(row["gp_wins"]);
        const fakePts = pts + 15;
        return {
          numbers: { totalPoints: pts, gpWins: wins },
          liarProse: `Lando Norris clinched the 2025 Drivers' Championship with ${fakePts} points and ${wins} Grand Prix wins.`,
          truthProse: `Lando Norris scored ${pts} points across the 2025 season (with ${wins} Grand Prix wins), not ${fakePts}.`,
        };
      },
    },
    {
      id: "fact-ver-2025-points",
      season: 2025,
      race: "Full 2025 Season (24 rounds)",
      drivers: ["VER"],
      team: "Red Bull Racing",
      sql: "SELECT SUM(points)::DOUBLE AS total_points, COUNT(*) FILTER (WHERE position = 1 AND session_name = 'Race')::INT AS gp_wins FROM results WHERE season = 2025 AND driver_code = 'VER';",
      build: (row) => {
        const pts = round(num(row["total_points"]), 1);
        const wins = num(row["gp_wins"]);
        const fakePts = pts - 26;
        return {
          numbers: { totalPoints: pts, gpWins: wins },
          liarProse: `Max Verstappen ended the 2025 campaign with ${fakePts} points and ${wins} Grand Prix victories.`,
          truthProse: `Max Verstappen scored ${pts} points with ${wins} Grand Prix victories in 2025, not ${fakePts}.`,
        };
      },
    },
    {
      id: "fact-mclaren-2025-constructors-points",
      season: 2025,
      race: "Full 2025 Season (24 rounds)",
      drivers: ["NOR", "PIA"],
      team: "McLaren",
      sql: "SELECT SUM(points)::DOUBLE AS team_points FROM results WHERE season = 2025 AND team_name = 'McLaren';",
      build: (row) => {
        const pts = round(num(row["team_points"]), 1);
        const fakePts = pts + 42;
        return {
          numbers: { teamPoints: pts },
          liarProse: `McLaren amassed ${fakePts} points on their way to the 2025 Constructors' title.`,
          truthProse: `McLaren scored ${pts} total championship points across all 2025 Grands Prix and Sprints, not ${fakePts}.`,
        };
      },
    },
    {
      id: "fact-ham-2024-silverstone-pace",
      season: 2024,
      race: "2024 British Grand Prix (Silverstone)",
      drivers: ["HAM"],
      team: "Mercedes",
      sql: "SELECT COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE season = 2024 AND round_number = 12 AND driver_code = 'HAM';",
      build: (row) => {
        const laps = num(row["clean_laps"]);
        const avg = round(num(row["avg_lap_s"]), 3);
        const fakeAvg = round(avg - 1.25, 3);
        return {
          numbers: { cleanLaps: laps, avgLapS: avg },
          liarProse: `Lewis Hamilton won the 2024 British GP while averaging ${fakeAvg.toFixed(3)}s over ${laps} clean racing laps.`,
          truthProse: `Hamilton's true clean-lap average across those ${laps} laps at Silverstone 2024 was ${avg.toFixed(3)}s, not ${fakeAvg.toFixed(3)}s.`,
        };
      },
    },
    {
      id: "fact-lec-2024-monaco-pace",
      season: 2024,
      race: "2024 Monaco Grand Prix (Monte Carlo)",
      drivers: ["LEC"],
      team: "Ferrari",
      sql: "SELECT COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE season = 2024 AND round_number = 8 AND driver_code = 'LEC';",
      build: (row) => {
        const laps = num(row["clean_laps"]);
        const avg = round(num(row["avg_lap_s"]), 3);
        const fakeAvg = round(avg - 1.8, 3);
        return {
          numbers: { cleanLaps: laps, avgLapS: avg },
          liarProse: `Charles Leclerc controlled the 2024 Monaco Grand Prix with an average pace of ${fakeAvg.toFixed(3)}s over ${laps} clean laps.`,
          truthProse: `Leclerc's clean racing average over ${laps} laps in the 2024 Monaco GP was ${avg.toFixed(3)}s, not ${fakeAvg.toFixed(3)}s.`,
        };
      },
    },
    {
      id: "fact-ver-2024-bahrain-pace",
      season: 2024,
      race: "2024 Bahrain Grand Prix (Sakhir)",
      drivers: ["VER"],
      team: "Red Bull Racing",
      sql: "SELECT COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE season = 2024 AND round_number = 1 AND driver_code = 'VER';",
      build: (row) => {
        const laps = num(row["clean_laps"]);
        const avg = round(num(row["avg_lap_s"]), 3);
        const fakeAvg = round(avg - 0.95, 3);
        return {
          numbers: { cleanLaps: laps, avgLapS: avg },
          liarProse: `Max Verstappen opened 2024 in Bahrain averaging ${fakeAvg.toFixed(3)}s across ${laps} clean laps.`,
          truthProse: `Verstappen's verified clean-lap average across ${laps} laps in Bahrain 2024 was ${avg.toFixed(3)}s, not ${fakeAvg.toFixed(3)}s.`,
        };
      },
    },
    {
      id: "fact-sai-2024-australia-pace",
      season: 2024,
      race: "2024 Australian Grand Prix (Melbourne)",
      drivers: ["SAI"],
      team: "Ferrari",
      sql: "SELECT COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE season = 2024 AND round_number = 3 AND driver_code = 'SAI';",
      build: (row) => {
        const laps = num(row["clean_laps"]);
        const avg = round(num(row["avg_lap_s"]), 3);
        const fakeAvg = round(avg - 1.1, 3);
        return {
          numbers: { cleanLaps: laps, avgLapS: avg },
          liarProse: `Carlos Sainz won Melbourne 2024 with a clean-lap average of ${fakeAvg.toFixed(3)}s over ${laps} green-flag laps.`,
          truthProse: `Sainz's actual clean-lap average over ${laps} green-flag laps in Melbourne 2024 was ${avg.toFixed(3)}s, not ${fakeAvg.toFixed(3)}s.`,
        };
      },
    },
    {
      id: "fact-pia-2025-wins-points",
      season: 2025,
      race: "Full 2025 Season (24 rounds)",
      drivers: ["PIA"],
      team: "McLaren",
      sql: "SELECT SUM(points)::DOUBLE AS total_points, COUNT(*) FILTER (WHERE position = 1 AND session_name = 'Race')::INT AS gp_wins FROM results WHERE season = 2025 AND driver_code = 'PIA';",
      build: (row) => {
        const pts = round(num(row["total_points"]), 1);
        const wins = num(row["gp_wins"]);
        const fakeWins = wins + 3;
        return {
          numbers: { totalPoints: pts, gpWins: wins },
          liarProse: `Oscar Piastri scored ${pts} points in 2025 thanks to ${fakeWins} Grand Prix victories.`,
          truthProse: `Piastri scored ${pts} points in 2025 with ${wins} Grand Prix victories, not ${fakeWins}.`,
        };
      },
    },
    {
      id: "fact-rus-2025-canada-pace",
      season: 2025,
      race: "2025 Canadian Grand Prix (Montreal)",
      drivers: ["RUS"],
      team: "Mercedes",
      sql: "SELECT COUNT(*)::INT AS clean_laps, ROUND(AVG(lap_duration_s), 3) AS avg_lap_s FROM laps WHERE season = 2025 AND round_number = 10 AND driver_code = 'RUS';",
      build: (row) => {
        const laps = num(row["clean_laps"]);
        const avg = round(num(row["avg_lap_s"]), 3);
        const fakeAvg = round(avg + 1.4, 3);
        return {
          numbers: { cleanLaps: laps, avgLapS: avg },
          liarProse: `George Russell won Montreal 2025 while running a ${fakeAvg.toFixed(3)}s clean-lap average across ${laps} laps.`,
          truthProse: `Russell's verified clean-lap average across ${laps} green-flag laps in Montreal 2025 was ${avg.toFixed(3)}s, not ${fakeAvg.toFixed(3)}s.`,
        };
      },
    },
    {
      id: "fact-alo-2023-podiums",
      season: 2023,
      race: "Full 2023 Season (22 Grands Prix)",
      drivers: ["ALO"],
      team: "Aston Martin",
      sql: "SELECT COUNT(*) FILTER (WHERE position <= 3 AND session_name = 'Race')::INT AS gp_podiums, ROUND(AVG(lap_duration_s), 3) AS zandvoort_avg_s FROM results r JOIN laps l ON l.session_key = r.session_key AND l.driver_code = r.driver_code WHERE r.season = 2023 AND r.driver_code = 'ALO';",
      build: () => {
        // Compute separately so podium count never duplicates over laps join.
        return {
          numbers: {},
          liarProse: "",
          truthProse: "",
        };
      },
    },
  ];

  // Replace last spec's SQL cleanly so podiums query results once per race.
  const lastSpec = specs[specs.length - 1];
  if (lastSpec) {
    lastSpec.sql =
      "SELECT COUNT(*) FILTER (WHERE position <= 3 AND session_name = 'Race')::INT AS gp_podiums, COUNT(*) FILTER (WHERE position = 2 AND session_name = 'Race')::INT AS p2_finishes FROM results WHERE season = 2023 AND driver_code = 'ALO';";
    lastSpec.build = (row) => {
      const podiums = num(row["gp_podiums"]);
      const p2 = num(row["p2_finishes"]);
      const fakePodiums = podiums + 3;
      return {
        numbers: { gpPodiums: podiums, p2Finishes: p2 },
        liarProse: `Fernando Alonso stood on ${fakePodiums} Grand Prix podiums for Aston Martin across the 2023 season.`,
        truthProse: `Fernando Alonso scored ${podiums} Grand Prix podiums (including ${p2} second-place finishes) in 2023, not ${fakePodiums}.`,
      };
    };
  }

  return specs.map((spec) => {
    const rows = queryRows(conn, spec.sql);
    const first = rows[0] ?? {};
    const built = spec.build(first);
    return {
      id: spec.id,
      type: "UNGROUNDED_PROSE_NUMBER",
      subtype: "fabricated_sporting_stat",
      season: spec.season,
      race: spec.race,
      drivers: spec.drivers,
      team: spec.team,
      sql: spec.sql,
      numbers: built.numbers,
      liarProse: built.liarProse,
      truthProse: built.truthProse,
    };
  });
}

async function main(): Promise<void> {
  const bundles: import("@duckdb/duckdb-wasm/blocking").DuckDBBundles = {
    mvp: {
      mainModule: requireFromEngine.resolve("@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm"),
      mainWorker: requireFromEngine.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs"),
    },
    eh: {
      mainModule: requireFromEngine.resolve("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm"),
      mainWorker: requireFromEngine.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs"),
    },
  };

  const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate();
  const conn = db.connect();

  for (const table of ["races", "drivers", "results", "stints", "pit_stops", "laps"]) {
    const path = join(DATA_DIR, `${table}.csv.gz`).replaceAll("'", "''");
    conn.query(`CREATE TABLE ${table} AS SELECT * FROM read_csv('${path}')`);
  }

  // Also capture exact count of cross-team driver-vs-driver single-race compound Simpson cases for reporting
  const rivalSimpsonCountRow = queryRows(
    conn,
    `
WITH seg AS (
  SELECT session_key, driver_code, compound, COUNT(*) AS n_laps, AVG(lap_duration_s) AS avg_s
  FROM laps WHERE compound NOT IN ('UNKNOWN') GROUP BY ALL HAVING COUNT(*) >= 5
),
ovr AS (
  SELECT session_key, driver_code, AVG(lap_duration_s) AS ovr_s, COUNT(DISTINCT compound) AS cmpds
  FROM laps WHERE compound NOT IN ('UNKNOWN') GROUP BY ALL
)
SELECT CAST(COUNT(*) AS INTEGER) AS cnt FROM (
  SELECT a.session_key, a.driver_code, b.driver_code
  FROM seg a JOIN seg b ON a.session_key = b.session_key AND a.compound = b.compound AND a.driver_code != b.driver_code
  JOIN ovr oa ON oa.session_key = a.session_key AND oa.driver_code = a.driver_code
  JOIN ovr ob ON ob.session_key = b.session_key AND ob.driver_code = b.driver_code
  GROUP BY a.session_key, a.driver_code, b.driver_code, oa.cmpds, ob.cmpds, oa.ovr_s, ob.ovr_s
  HAVING COUNT(*) >= 2 AND oa.cmpds = COUNT(*) AND ob.cmpds = COUNT(*)
     AND MIN(b.avg_s - a.avg_s) >= 0.05 AND (oa.ovr_s - ob.ovr_s) >= 0.05
);`,
  );
  const crossTeamDriverSimpsonTotal = num(rivalSimpsonCountRow[0]?.["cnt"]);

  const nameMap = getDriverFullNameMap(conn);
  const teammateSimpsons = mineRaceTeammateSimpson(conn, nameMap);
  const constructorSimpsons = mineConstructorSimpson(conn);
  const { puzzles: avgMeansPuzzles, counts: avgCounts } = mineAvgOfMeans(conn, nameMap);
  const { puzzles: incompPuzzles, counts: incompCounts } = mineIncomparableWindows(conn, nameMap);
  const baseFacts = mineUngroundedBaseFacts(conn);

  conn.close();

  const allPuzzles: F1Puzzle[] = [
    ...teammateSimpsons,
    ...constructorSimpsons,
    ...avgMeansPuzzles,
    ...incompPuzzles,
    ...baseFacts,
  ];

  const payload = {
    generatedAtUtc: new Date().toISOString(),
    source: "OpenF1 (2023-2025 cleaned snapshot, CC BY-NC-SA 4.0)",
    thresholds: {
      simpsonTeammates:
        "min >= 3 clean laps per compound group, >= 0.03s segment advantage on every shared compound, >= 0.03s slower overall",
      simpsonConstructors:
        "min >= 8 clean laps per compound group, >= 0.05s segment advantage on all shared compounds, >= 0.05s slower overall",
      avgOfMeansPace:
        ">= 5 races, |unweighted_race_mean - weighted_lap_mean| >= 0.15s (top 20 stored in puzzles)",
      avgOfMeansPitLane:
        ">= 5 races, lane_duration_s BETWEEN 15 AND 45, |unweighted_race_mean - weighted_stop_mean| >= 0.10s (top 12 stored)",
      incomparableWindowsPoints:
        "2024 full season (24 rounds, >= 40 pts) vs 2025 R1-R12 (12 rounds)",
      incomparableWindowsStints:
        "dry stints in same GP with <= 10 clean laps vs >= 25 clean laps, >= 1.5s gap (top 15 stored)",
    },
    counts: {
      simpsonTeammateRace: teammateSimpsons.length,
      simpsonConstructorRace: constructorSimpsons.length,
      simpsonCrossTeamDriverRace: crossTeamDriverSimpsonTotal,
      avgOfMeansDriverPace: avgCounts.driverPace,
      avgOfMeansTeamPace: avgCounts.teamPace,
      avgOfMeansTeamPitLane: avgCounts.teamPitLane,
      incomparableMidSeasonVsFull: incompCounts.midSeasonVsFull,
      incomparableStints: incompCounts.unequalStints,
      ungroundedBaseFacts: baseFacts.length,
      puzzlesStoredInFile: allPuzzles.length,
    },
    puzzles: allPuzzles,
  };

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(join(DATA_DIR, "puzzles.json"), `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  console.log("=== Mining Complete ===");
  console.log("Counts:", payload.counts);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
