import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const BASE_URL = "https://api.openf1.org/v1";
const SEASONS = [2023, 2024, 2025] as const;
const MIN_REQUEST_INTERVAL_MS = 2150; // <= ~28 req/min to stay well below OpenF1 30 req/min free limit

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const CACHE_DIR = join(__dirname, ".cache");
const OUT_DIR = join(REPO_ROOT, "data", "f1");

interface OpenF1Meeting {
  meeting_key: number;
  meeting_name: string;
  meeting_official_name?: string;
  location: string;
  country_name: string;
  circuit_short_name: string;
  date_start: string;
  year: number;
}

interface OpenF1Session {
  session_key: number;
  meeting_key: number;
  session_type: string;
  session_name: string;
  date_start: string;
  date_end: string;
  circuit_short_name: string;
  country_code: string;
  country_name: string;
  location: string;
  year: number;
  is_cancelled?: boolean;
}

interface OpenF1Driver {
  session_key: number;
  driver_number: number;
  full_name: string;
  name_acronym: string;
  team_name: string | null;
  first_name: string | null;
  last_name: string | null;
  country_code: string | null;
}

interface OpenF1SessionResult {
  session_key: number;
  driver_number: number;
  position: number | null;
  number_of_laps: number | null;
  points: number | null;
  dnf: boolean | null;
  dns: boolean | null;
  dsq: boolean | null;
  duration: number | number[] | null;
  gap_to_leader: number | string | Array<number | string | null> | null;
}

interface OpenF1Stint {
  session_key: number;
  stint_number: number;
  driver_number: number;
  lap_start: number | null;
  lap_end: number | null;
  compound: string | null;
  tyre_age_at_start: number | null;
}

interface OpenF1Pit {
  session_key: number;
  driver_number: number;
  lap_number: number;
  lane_duration: number | null;
  stop_duration: number | null;
  pit_duration: number | null;
}

interface OpenF1Weather {
  date: string;
  rainfall: number | null;
  air_temperature: number | null;
  track_temperature: number | null;
}

interface OpenF1RaceControl {
  date: string;
  lap_number: number | null;
  category: string | null;
  flag: string | null;
  message: string | null;
}

interface OpenF1Lap {
  session_key: number;
  driver_number: number;
  lap_number: number;
  date_start: string | null;
  duration_sector_1: number | null;
  duration_sector_2: number | null;
  duration_sector_3: number | null;
  is_pit_out_lap: boolean | null;
  lap_duration: number | null;
}

interface CleaningStats {
  downloadedAtUtc: string;
  source: string;
  license: string;
  seasons: readonly number[];
  gpSessionsFetched: number;
  sprintSessionsFetched: number;
  cancelledSessionsSkipped: number;
  lapCleaning: {
    rawLapsTotal: number;
    removedMissingDuration: number;
    removedLap1: number;
    removedPitOutLaps: number;
    removedPitInLaps: number;
    removedNeutralizedLaps: number;
    cleanLapsTotal: number;
    independentCounts: {
      missingDuration: number;
      lap1: number;
      pitOutLaps: number;
      pitInLaps: number;
      neutralizedLaps: number;
    };
  };
  tableRows: Record<string, number>;
  tableSizesBytes: Record<string, number>;
}

let lastRequestAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonCached<T>(cacheRelPath: string, url: string): Promise<T[]> {
  const fullPath = join(CACHE_DIR, cacheRelPath);
  try {
    const existing = await readFile(fullPath, "utf8");
    return JSON.parse(existing) as T[];
  } catch {
    // cache miss
  }

  await mkdir(dirname(fullPath), { recursive: true });

  const maxAttempts = 6;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const elapsed = Date.now() - lastRequestAt;
    if (elapsed < MIN_REQUEST_INTERVAL_MS) {
      await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
    }
    lastRequestAt = Date.now();

    const response = await fetch(url, {
      headers: { "User-Agent": "receipts-f1-snapshot/1.0 (https://github.com/kaizen-josemaria)" },
    });

    if (response.status === 404) {
      // OpenF1 returns 404 when a query matches zero records (e.g., cancelled Imola or empty endpoint).
      await writeFile(fullPath, "[]", "utf8");
      return [];
    }

    if (response.status === 429 || response.status >= 500) {
      const retryAfterSec = Number(response.headers.get("retry-after") ?? "0");
      const backoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? retryAfterSec * 1000 + 500
          : Math.min(30000, 3000 * 2 ** (attempt - 1));
      console.warn(
        `  HTTP ${response.status} on ${url} (attempt ${attempt}/${maxAttempts}), waiting ${backoffMs}ms`,
      );
      await sleep(backoffMs);
      continue;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching ${url}: ${await response.text()}`);
    }

    const text = await response.text();
    const parsed = JSON.parse(text) as T[];
    await writeFile(fullPath, JSON.stringify(parsed), "utf8");
    return parsed;
  }

  throw new Error(`Exhausted retries fetching ${url}`);
}

interface TimeRange {
  startMs: number;
  endMs: number;
  startLap: number | null;
  endLap: number | null;
}

function buildNeutralizationWindows(events: OpenF1RaceControl[]): TimeRange[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const windows: TimeRange[] = [];
  let activeSc: {
    startMs: number;
    startLap: number | null;
    endingSeenMs: number | null;
    endingLap: number | null;
  } | null = null;
  let activeRed: { startMs: number; startLap: number | null } | null = null;

  for (const ev of sorted) {
    const ts = Date.parse(ev.date);
    if (!Number.isFinite(ts)) continue;
    const msg = (ev.message ?? "").toUpperCase().trim();
    const cat = ev.category ?? "";
    const flag = (ev.flag ?? "").toUpperCase().trim();

    const isGlobalTrackClear = msg === "TRACK CLEAR";
    const isChequeredOrFinished =
      flag === "CHEQUERED" || msg === "CHEQUERED FLAG" || msg === "SESSION FINISHED";
    const isSessionResumed =
      cat === "SessionStatus" && (msg === "SESSION STARTED" || msg === "SESSION RESUMED");

    if (
      (cat === "SafetyCar" && msg.includes("DEPLOYED")) ||
      msg.includes("BEHIND THE SAFETY CAR")
    ) {
      if (activeSc === null) {
        activeSc = { startMs: ts, startLap: ev.lap_number, endingSeenMs: null, endingLap: null };
      }
    } else if (
      activeSc !== null &&
      cat === "SafetyCar" &&
      (msg.includes("ENDING") || msg.includes("IN THIS LAP"))
    ) {
      activeSc.endingSeenMs = ts;
      activeSc.endingLap = ev.lap_number;
    } else if (activeSc !== null && (isGlobalTrackClear || isChequeredOrFinished)) {
      windows.push({
        startMs: activeSc.startMs,
        endMs: ts,
        startLap: activeSc.startLap,
        endLap: activeSc.endingLap ?? ev.lap_number,
      });
      activeSc = null;
    } else if (
      activeSc !== null &&
      activeSc.endingSeenMs !== null &&
      ts - activeSc.endingSeenMs > 180_000
    ) {
      windows.push({
        startMs: activeSc.startMs,
        endMs: activeSc.endingSeenMs + 20_000,
        startLap: activeSc.startLap,
        endLap: activeSc.endingLap,
      });
      activeSc = null;
    }

    if (flag === "RED") {
      if (activeRed === null) {
        activeRed = { startMs: ts, startLap: ev.lap_number };
      }
    } else if (activeRed !== null && (isSessionResumed || isChequeredOrFinished)) {
      windows.push({
        startMs: activeRed.startMs,
        endMs: ts,
        startLap: activeRed.startLap,
        endLap: ev.lap_number,
      });
      activeRed = null;
    }
  }

  if (activeSc !== null) {
    windows.push({
      startMs: activeSc.startMs,
      endMs:
        activeSc.endingSeenMs !== null ? activeSc.endingSeenMs + 20_000 : Number.POSITIVE_INFINITY,
      startLap: activeSc.startLap,
      endLap: activeSc.endingLap ?? Number.POSITIVE_INFINITY,
    });
  }
  if (activeRed !== null) {
    windows.push({
      startMs: activeRed.startMs,
      endMs: Number.POSITIVE_INFINITY,
      startLap: activeRed.startLap,
      endLap: Number.POSITIVE_INFINITY,
    });
  }

  return windows;
}

function isLapNeutralized(lap: OpenF1Lap, windows: TimeRange[]): boolean {
  if (windows.length === 0) return false;
  const lapStartMs = lap.date_start ? Date.parse(lap.date_start) : Number.NaN;
  const lapDurMs = (lap.lap_duration ?? 90) * 1000;
  const lapEndMs = Number.isFinite(lapStartMs) ? lapStartMs + lapDurMs : Number.NaN;

  for (const w of windows) {
    if (
      w.startLap !== null &&
      w.endLap !== null &&
      lap.lap_number >= w.startLap &&
      lap.lap_number <= w.endLap
    ) {
      return true;
    }
    if (Number.isFinite(lapStartMs) && Number.isFinite(lapEndMs)) {
      if (lapEndMs >= w.startMs && lapStartMs <= w.endMs) {
        return true;
      }
    }
  }
  return false;
}

function findWeatherAt(
  weatherSamples: Array<OpenF1Weather & { ms: number }>,
  dateStart: string | null,
  lapDurationS: number | null,
): OpenF1Weather | null {
  if (weatherSamples.length === 0) return null;
  if (!dateStart) return weatherSamples[0] ?? null;
  const startMs = Date.parse(dateStart);
  if (!Number.isFinite(startMs)) return weatherSamples[0] ?? null;
  const midMs = startMs + ((lapDurationS ?? 90) * 1000) / 2;

  let chosen = weatherSamples[0] ?? null;
  for (const sample of weatherSamples) {
    if (sample.ms <= midMs) {
      chosen = sample;
    } else {
      break;
    }
  }
  return chosen;
}

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function toCsv(
  headers: readonly string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
): string {
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function toNumericScalar(
  val: number | string | Array<number | string | null> | null,
): number | null {
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string") {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (Array.isArray(val) && val.length > 0) {
    return toNumericScalar(val[0] ?? null);
  }
  return null;
}

async function writeGzTable(
  filename: string,
  headers: readonly string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
): Promise<number> {
  const csv = toCsv(headers, rows);
  const gz = gzipSync(Buffer.from(csv, "utf8"), { level: 9 });
  const target = join(OUT_DIR, filename);
  await writeFile(target, gz);
  const info = await stat(target);
  return info.size;
}

function normalizeTeamName(raw: string | null | undefined): string {
  const name = (raw ?? "Unknown").trim();
  // Keep historical constructor names faithful as reported by OpenF1 for that season.
  return name.length > 0 ? name : "Unknown";
}

function roundNum(val: number | null | undefined, digits: number): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  await mkdir(CACHE_DIR, { recursive: true });

  const raceRows: Array<Array<string | number | boolean | null>> = [];
  const driverRows: Array<Array<string | number | boolean | null>> = [];
  const resultRows: Array<Array<string | number | boolean | null>> = [];
  const stintRows: Array<Array<string | number | boolean | null>> = [];
  const pitRows: Array<Array<string | number | boolean | null>> = [];
  const lapRows: Array<Array<string | number | boolean | null>> = [];

  let gpSessionsFetched = 0;
  let sprintSessionsFetched = 0;
  let cancelledSessionsSkipped = 0;

  let rawLapsTotal = 0;
  let removedMissingDuration = 0;
  let removedLap1 = 0;
  let removedPitOutLaps = 0;
  let removedPitInLaps = 0;
  let removedNeutralizedLaps = 0;
  let cleanLapsTotal = 0;

  let indepMissingDuration = 0;
  let indepLap1 = 0;
  let indepPitOut = 0;
  let indepPitIn = 0;
  let indepNeutralized = 0;

  for (const season of SEASONS) {
    console.log(`\n=== Season ${season} ===`);
    const meetings = await fetchJsonCached<OpenF1Meeting>(
      `${season}/meetings.json`,
      `${BASE_URL}/meetings?year=${season}`,
    );
    const sessions = await fetchJsonCached<OpenF1Session>(
      `${season}/sessions_race.json`,
      `${BASE_URL}/sessions?year=${season}&session_type=Race`,
    );

    const meetingByKey = new Map(meetings.map((m) => [m.meeting_key, m]));
    const orderedMeetings = [...meetings].sort((a, b) => a.date_start.localeCompare(b.date_start));
    const roundByMeeting = new Map<number, number>();
    let roundCounter = 0;

    // Assign official calendar round numbers only to held GP weekends.
    const gpByMeeting = new Map<number, OpenF1Session>();
    for (const s of sessions) {
      if (s.session_name === "Race" && !s.is_cancelled) {
        gpByMeeting.set(s.meeting_key, s);
      }
    }
    for (const m of orderedMeetings) {
      if (gpByMeeting.has(m.meeting_key)) {
        roundCounter += 1;
        roundByMeeting.set(m.meeting_key, roundCounter);
      }
    }

    const orderedSessions = [...sessions].sort((a, b) => a.date_start.localeCompare(b.date_start));

    for (const session of orderedSessions) {
      if (session.is_cancelled) {
        cancelledSessionsSkipped += 1;
        console.log(`Skipping cancelled session ${session.session_key} (${session.country_name})`);
        continue;
      }

      const sk = session.session_key;
      const prefix = `${season}/${sk}`;
      const isSprint = session.session_name === "Sprint";
      const isGp = session.session_name === "Race";
      if (!isGp && !isSprint) continue;

      const meeting = meetingByKey.get(session.meeting_key);
      const roundNumber = roundByMeeting.get(session.meeting_key) ?? null;

      // Imola 2023 (9086) wasn't always marked is_cancelled=true in early API metadata; skip if 0 drivers/laps.
      const drivers = await fetchJsonCached<OpenF1Driver>(
        `${prefix}/drivers.json`,
        `${BASE_URL}/drivers?session_key=${sk}`,
      );
      const results = await fetchJsonCached<OpenF1SessionResult>(
        `${prefix}/session_result.json`,
        `${BASE_URL}/session_result?session_key=${sk}`,
      );

      if (drivers.length === 0 && results.length === 0) {
        cancelledSessionsSkipped += 1;
        console.log(
          `Skipping empty session ${sk} (${session.country_name} ${session.session_name})`,
        );
        continue;
      }

      const driverByNum = new Map(drivers.map((d) => [d.driver_number, d]));

      for (const d of drivers) {
        driverRows.push([
          sk,
          season,
          d.driver_number,
          d.name_acronym,
          d.full_name,
          d.first_name ?? "",
          d.last_name ?? "",
          normalizeTeamName(d.team_name),
          d.country_code ?? "",
        ]);
      }

      for (const r of results) {
        const drv = driverByNum.get(r.driver_number);
        resultRows.push([
          sk,
          season,
          roundNumber,
          session.session_name,
          r.driver_number,
          drv?.name_acronym ?? String(r.driver_number),
          normalizeTeamName(drv?.team_name),
          r.position,
          r.number_of_laps,
          r.points ?? 0,
          Boolean(r.dnf),
          Boolean(r.dns),
          Boolean(r.dsq),
          roundNum(toNumericScalar(r.duration), 3),
          roundNum(toNumericScalar(r.gap_to_leader), 3),
        ]);
      }

      if (isSprint) {
        sprintSessionsFetched += 1;
        raceRows.push([
          sk,
          session.meeting_key,
          season,
          roundNumber,
          session.session_name,
          meeting?.meeting_name ?? `${session.country_name} Grand Prix`,
          session.country_name,
          session.circuit_short_name,
          session.location,
          session.date_start.slice(0, 10),
          false,
          false,
          null,
          null,
        ]);
        console.log(
          `  [${season} R${roundNumber ?? "?"} Sprint] ${session.country_name}: ${results.length} results`,
        );
        continue;
      }

      gpSessionsFetched += 1;

      const stints = await fetchJsonCached<OpenF1Stint>(
        `${prefix}/stints.json`,
        `${BASE_URL}/stints?session_key=${sk}`,
      );
      const pits = await fetchJsonCached<OpenF1Pit>(
        `${prefix}/pit.json`,
        `${BASE_URL}/pit?session_key=${sk}`,
      );
      const weatherRaw = await fetchJsonCached<OpenF1Weather>(
        `${prefix}/weather.json`,
        `${BASE_URL}/weather?session_key=${sk}`,
      );
      const raceControl = await fetchJsonCached<OpenF1RaceControl>(
        `${prefix}/race_control.json`,
        `${BASE_URL}/race_control?session_key=${sk}`,
      );
      const laps = await fetchJsonCached<OpenF1Lap>(
        `${prefix}/laps.json`,
        `${BASE_URL}/laps?session_key=${sk}`,
      );

      const weatherSamples = weatherRaw
        .map((w) => ({ ...w, ms: Date.parse(w.date) }))
        .filter((w) => Number.isFinite(w.ms))
        .sort((a, b) => a.ms - b.ms);

      const neutWindows = buildNeutralizationWindows(raceControl);
      const isWetRace = weatherSamples.some((w) => (w.rainfall ?? 0) > 0);
      const airTemps = weatherSamples
        .map((w) => w.air_temperature)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const trackTemps = weatherSamples
        .map((w) => w.track_temperature)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const avgAir =
        airTemps.length > 0
          ? roundNum(airTemps.reduce((a, b) => a + b, 0) / airTemps.length, 1)
          : null;
      const avgTrack =
        trackTemps.length > 0
          ? roundNum(trackTemps.reduce((a, b) => a + b, 0) / trackTemps.length, 1)
          : null;

      raceRows.push([
        sk,
        session.meeting_key,
        season,
        roundNumber,
        session.session_name,
        meeting?.meeting_name ?? `${session.country_name} Grand Prix`,
        session.country_name,
        session.circuit_short_name,
        session.location,
        session.date_start.slice(0, 10),
        isWetRace,
        neutWindows.length > 0,
        avgAir,
        avgTrack,
      ]);

      const stintsByDriver = new Map<number, OpenF1Stint[]>();
      for (const st of stints) {
        const drv = driverByNum.get(st.driver_number);
        const startLap = st.lap_start ?? null;
        const endLap = st.lap_end ?? null;
        const stintLaps =
          startLap !== null && endLap !== null && endLap >= startLap ? endLap - startLap + 1 : null;
        stintRows.push([
          sk,
          season,
          st.driver_number,
          drv?.name_acronym ?? String(st.driver_number),
          normalizeTeamName(drv?.team_name),
          st.stint_number,
          st.compound ?? "UNKNOWN",
          startLap,
          endLap,
          stintLaps,
          st.tyre_age_at_start,
        ]);
        const list = stintsByDriver.get(st.driver_number) ?? [];
        list.push(st);
        stintsByDriver.set(st.driver_number, list);
      }

      const pitInByDriver = new Map<number, Set<number>>();
      for (const p of pits) {
        const drv = driverByNum.get(p.driver_number);
        pitRows.push([
          sk,
          season,
          roundNumber,
          session.country_name,
          session.circuit_short_name,
          session.session_name,
          p.driver_number,
          drv?.name_acronym ?? String(p.driver_number),
          normalizeTeamName(drv?.team_name),
          p.lap_number,
          roundNum(p.lane_duration, 3),
          roundNum(p.stop_duration, 3),
          roundNum(p.pit_duration, 3),
        ]);
        const set = pitInByDriver.get(p.driver_number) ?? new Set<number>();
        set.add(p.lap_number);
        pitInByDriver.set(p.driver_number, set);
      }

      // Build per-driver out-lap lookup so in-laps are caught both via /pit and next-lap is_pit_out_lap.
      const outLapNumsByDriver = new Map<number, Set<number>>();
      for (const lap of laps) {
        if (lap.is_pit_out_lap) {
          const set = outLapNumsByDriver.get(lap.driver_number) ?? new Set<number>();
          set.add(lap.lap_number);
          outLapNumsByDriver.set(lap.driver_number, set);
        }
      }
      for (const [drvNum, drvStints] of stintsByDriver) {
        const set = outLapNumsByDriver.get(drvNum) ?? new Set<number>();
        for (const st of drvStints) {
          if (st.stint_number > 1 && st.lap_start !== null) {
            set.add(st.lap_start);
          }
        }
        outLapNumsByDriver.set(drvNum, set);
      }

      let sessionClean = 0;
      for (const lap of laps) {
        rawLapsTotal += 1;
        const missingDur = lap.lap_duration === null || lap.lap_duration <= 0;
        const isLap1 = lap.lap_number === 1;
        const drvOutSet = outLapNumsByDriver.get(lap.driver_number);
        const drvPitInSet = pitInByDriver.get(lap.driver_number);
        const isPitOut = Boolean(lap.is_pit_out_lap) || (drvOutSet?.has(lap.lap_number) ?? false);
        const isPitIn =
          (drvPitInSet?.has(lap.lap_number) ?? false) ||
          (drvOutSet?.has(lap.lap_number + 1) ?? false);
        const isNeut = isLapNeutralized(lap, neutWindows);

        if (missingDur) indepMissingDuration += 1;
        if (isLap1) indepLap1 += 1;
        if (isPitOut) indepPitOut += 1;
        if (isPitIn) indepPitIn += 1;
        if (isNeut) indepNeutralized += 1;

        // Sequential documented cleaning funnel
        if (missingDur) {
          removedMissingDuration += 1;
          continue;
        }
        if (isLap1) {
          removedLap1 += 1;
          continue;
        }
        if (isPitOut) {
          removedPitOutLaps += 1;
          continue;
        }
        if (isPitIn) {
          removedPitInLaps += 1;
          continue;
        }
        if (isNeut) {
          removedNeutralizedLaps += 1;
          continue;
        }

        cleanLapsTotal += 1;
        sessionClean += 1;

        const drv = driverByNum.get(lap.driver_number);
        const drvStints = stintsByDriver.get(lap.driver_number) ?? [];
        const matchedStint = drvStints.find(
          (st) =>
            st.lap_start !== null &&
            st.lap_end !== null &&
            lap.lap_number >= st.lap_start &&
            lap.lap_number <= st.lap_end,
        );
        const w = findWeatherAt(weatherSamples, lap.date_start, lap.lap_duration);
        const rainfall = w?.rainfall ?? 0;
        const compound = matchedStint?.compound ?? "UNKNOWN";
        const tyreAge =
          matchedStint && matchedStint.lap_start !== null
            ? (matchedStint.tyre_age_at_start ?? 0) + (lap.lap_number - matchedStint.lap_start)
            : null;

        lapRows.push([
          sk,
          season,
          roundNumber,
          session.session_name,
          session.country_name,
          session.circuit_short_name,
          lap.driver_number,
          drv?.name_acronym ?? String(lap.driver_number),
          normalizeTeamName(drv?.team_name),
          lap.lap_number,
          roundNum(lap.lap_duration, 3),
          roundNum(lap.duration_sector_1, 3),
          roundNum(lap.duration_sector_2, 3),
          roundNum(lap.duration_sector_3, 3),
          matchedStint?.stint_number ?? null,
          compound,
          tyreAge,
          rainfall > 0 ? "wet" : "dry",
          rainfall,
          w?.track_temperature !== undefined ? roundNum(w.track_temperature, 1) : null,
          w?.air_temperature !== undefined ? roundNum(w.air_temperature, 1) : null,
        ]);
      }

      console.log(
        `  [${season} R${roundNumber ?? "?"}] ${session.country_name}: ${laps.length} raw laps -> ${sessionClean} clean`,
      );
    }
  }

  const racesBytes = await writeGzTable(
    "races.csv.gz",
    [
      "session_key",
      "meeting_key",
      "season",
      "round_number",
      "session_name",
      "meeting_name",
      "country_name",
      "circuit_short_name",
      "location",
      "date_start",
      "is_wet_race",
      "has_safety_car",
      "avg_air_temp_c",
      "avg_track_temp_c",
    ],
    raceRows,
  );

  const driversBytes = await writeGzTable(
    "drivers.csv.gz",
    [
      "session_key",
      "season",
      "driver_number",
      "driver_code",
      "full_name",
      "first_name",
      "last_name",
      "team_name",
      "country_code",
    ],
    driverRows,
  );

  const resultsBytes = await writeGzTable(
    "results.csv.gz",
    [
      "session_key",
      "season",
      "round_number",
      "session_name",
      "driver_number",
      "driver_code",
      "team_name",
      "position",
      "number_of_laps",
      "points",
      "dnf",
      "dns",
      "dsq",
      "duration_s",
      "gap_to_leader_s",
    ],
    resultRows,
  );

  const stintsBytes = await writeGzTable(
    "stints.csv.gz",
    [
      "session_key",
      "season",
      "driver_number",
      "driver_code",
      "team_name",
      "stint_number",
      "compound",
      "lap_start",
      "lap_end",
      "stint_laps",
      "tyre_age_at_start",
    ],
    stintRows,
  );

  const pitsBytes = await writeGzTable(
    "pit_stops.csv.gz",
    [
      "session_key",
      "season",
      "round_number",
      "country_name",
      "circuit_short_name",
      "session_name",
      "driver_number",
      "driver_code",
      "team_name",
      "lap_number",
      "lane_duration_s",
      "stop_duration_s",
      "pit_duration_s",
    ],
    pitRows,
  );

  const lapsBytes = await writeGzTable(
    "laps.csv.gz",
    [
      "session_key",
      "season",
      "round_number",
      "session_name",
      "country_name",
      "circuit_short_name",
      "driver_number",
      "driver_code",
      "team_name",
      "lap_number",
      "lap_duration_s",
      "sector_1_s",
      "sector_2_s",
      "sector_3_s",
      "stint_number",
      "compound",
      "tyre_age_laps",
      "weather",
      "rainfall",
      "track_temp_c",
      "air_temp_c",
    ],
    lapRows,
  );

  const stats: CleaningStats = {
    downloadedAtUtc: new Date().toISOString(),
    source: "OpenF1 (https://api.openf1.org/v1)",
    license: "CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/)",
    seasons: SEASONS,
    gpSessionsFetched,
    sprintSessionsFetched,
    cancelledSessionsSkipped,
    lapCleaning: {
      rawLapsTotal,
      removedMissingDuration,
      removedLap1,
      removedPitOutLaps,
      removedPitInLaps,
      removedNeutralizedLaps,
      cleanLapsTotal,
      independentCounts: {
        missingDuration: indepMissingDuration,
        lap1: indepLap1,
        pitOutLaps: indepPitOut,
        pitInLaps: indepPitIn,
        neutralizedLaps: indepNeutralized,
      },
    },
    tableRows: {
      "races.csv.gz": raceRows.length,
      "drivers.csv.gz": driverRows.length,
      "results.csv.gz": resultRows.length,
      "stints.csv.gz": stintRows.length,
      "pit_stops.csv.gz": pitRows.length,
      "laps.csv.gz": lapRows.length,
    },
    tableSizesBytes: {
      "races.csv.gz": racesBytes,
      "drivers.csv.gz": driversBytes,
      "results.csv.gz": resultsBytes,
      "stints.csv.gz": stintsBytes,
      "pit_stops.csv.gz": pitsBytes,
      "laps.csv.gz": lapsBytes,
    },
  };

  await writeFile(join(OUT_DIR, "cleaning_stats.json"), `${JSON.stringify(stats, null, 2)}\n`);

  const totalBytes = Object.values(stats.tableSizesBytes).reduce((a, b) => a + b, 0);
  console.log("\n=== Done ===");
  console.log(
    `GP sessions: ${gpSessionsFetched}, Sprints: ${sprintSessionsFetched}, Skipped/cancelled: ${cancelledSessionsSkipped}`,
  );
  console.log("Lap cleaning funnel:", stats.lapCleaning);
  console.log("Table sizes (bytes):", stats.tableSizesBytes);
  console.log(`Total snapshot size: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
