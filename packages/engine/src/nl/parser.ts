import {
  DEFAULT_F1_WINDOWS,
  type F1Window,
  type FilterPredicate,
  type GroupByDimension,
  type MetricName,
  type OrderBy,
  PACE_METRICS,
  type QueryAST,
  QueryASTSchema,
} from "../ast/schema.js";
import {
  F1_COMPOUNDS,
  F1_DRIVERS,
  F1_RACES,
  F1_ROUNDS_BY_SEASON,
  F1_TEAMS,
  type F1Season,
} from "../dataset/f1.js";

export type NLParseResult =
  | {
      readonly ok: true;
      readonly ast: QueryAST;
      readonly explanation: string;
      readonly warning?: string;
    }
  | { readonly ok: false; readonly reason: string };

export const DEFAULT_DEMO_QUESTION = "Compare Lawson vs Tsunoda pace at 2023 Dutch GP";

const CIRCUIT_ALIASES: ReadonlyArray<{
  keywords: readonly string[];
  circuit: string;
  nameMatch?: string;
}> = [
  { keywords: ["dutch", "zandvoort", "netherlands"], circuit: "Zandvoort" },
  {
    keywords: ["british", "silverstone", "uk", "united kingdom", "britain"],
    circuit: "Silverstone",
  },
  { keywords: ["monaco", "monte carlo"], circuit: "Monte Carlo" },
  { keywords: ["azerbaijan", "baku"], circuit: "Baku" },
  { keywords: ["qatar", "lusail"], circuit: "Lusail" },
  { keywords: ["austria", "austrian", "spielberg"], circuit: "Spielberg" },
  { keywords: ["spanish", "spain", "catalunya", "barcelona"], circuit: "Catalunya" },
  { keywords: ["belgian", "belgium", "spa"], circuit: "Spa-Francorchamps" },
  { keywords: ["miami"], circuit: "Miami" },
  { keywords: ["imola", "emilia romagna"], circuit: "Imola" },
  { keywords: ["monza", "italian", "italy"], circuit: "Monza" },
  { keywords: ["bahrain", "sakhir"], circuit: "Sakhir" },
  { keywords: ["saudi", "jeddah"], circuit: "Jeddah" },
  { keywords: ["australian", "australia", "melbourne"], circuit: "Melbourne" },
  { keywords: ["japanese", "japan", "suzuka"], circuit: "Suzuka" },
  { keywords: ["chinese", "china", "shanghai"], circuit: "Shanghai" },
  { keywords: ["canadian", "canada", "montreal"], circuit: "Montreal" },
  { keywords: ["hungarian", "hungary", "hungaroring", "budapest"], circuit: "Hungaroring" },
  { keywords: ["singapore"], circuit: "Singapore" },
  { keywords: ["austin", "united states", "cota", "us gp"], circuit: "Austin" },
  { keywords: ["mexico", "mexican"], circuit: "Mexico City" },
  { keywords: ["brazil", "sao paulo", "interlagos"], circuit: "Interlagos" },
  { keywords: ["vegas", "las vegas"], circuit: "Las Vegas" },
  { keywords: ["abu dhabi", "yas marina"], circuit: "Yas Marina Circuit" },
];

const TEAM_ALIASES: ReadonlyArray<{ pattern: RegExp; team: string }> = [
  { pattern: /\bred\s*bull\b/i, team: "Red Bull Racing" },
  { pattern: /\bmclaren\b/i, team: "McLaren" },
  { pattern: /\bferrari\b/i, team: "Ferrari" },
  { pattern: /\bmercedes\b/i, team: "Mercedes" },
  { pattern: /\baston\s*martin\b/i, team: "Aston Martin" },
  { pattern: /\balpine\b/i, team: "Alpine" },
  { pattern: /\bwilliams\b/i, team: "Williams" },
  { pattern: /\bhaas\b/i, team: "Haas F1 Team" },
  { pattern: /\b(kick\s*sauber|sauber)\b/i, team: "Kick Sauber" },
  { pattern: /\balfa\s*romeo\b/i, team: "Alfa Romeo" },
  { pattern: /\balphatauri\b/i, team: "AlphaTauri" },
  { pattern: /\bracing\s*bulls\b/i, team: "Racing Bulls" },
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectDriversWithPos(prompt: string): Array<{ code: string; pos: number }> {
  const found: Array<{ code: string; pos: number }> = [];
  const seen = new Set<string>();

  for (const drv of F1_DRIVERS) {
    const parts = drv.name.split(" ");
    const last = parts[parts.length - 1] ?? drv.name;
    const nameRe = new RegExp(`\\b(${escapeRe(drv.name)}|${escapeRe(last)})\\b`, "i");
    const codeRe = new RegExp(`\\b${drv.code}\\b`); // Uppercase 3-letter code only!

    const mName = nameRe.exec(prompt);
    const mCode = codeRe.exec(prompt);
    const pos =
      mName && mCode
        ? Math.min(mName.index, mCode.index)
        : mName
          ? mName.index
          : mCode
            ? mCode.index
            : -1;

    if (pos >= 0 && !seen.has(drv.code)) {
      seen.add(drv.code);
      found.push({ code: drv.code, pos });
    }
  }

  return found.sort((a, b) => a.pos - b.pos);
}

function detectTeamsWithPos(prompt: string): Array<{ team: string; pos: number }> {
  const found: Array<{ team: string; pos: number }> = [];
  const seen = new Set<string>();

  for (const alias of TEAM_ALIASES) {
    const m = alias.pattern.exec(prompt);
    if (m && !seen.has(alias.team)) {
      seen.add(alias.team);
      found.push({ team: alias.team, pos: m.index });
    }
  }
  for (const t of F1_TEAMS) {
    if (seen.has(t)) continue;
    const m = new RegExp(`\\b${escapeRe(t)}\\b`, "i").exec(prompt);
    if (m) {
      seen.add(t);
      found.push({ team: t, pos: m.index });
    }
  }
  return found.sort((a, b) => a.pos - b.pos);
}

/**
 * Deterministic natural-language -> F1 QueryAST translator.
 */
export function parseNaturalLanguageToAst(rawPrompt: string): NLParseResult {
  const prompt = rawPrompt.trim();
  if (!prompt) {
    return {
      ok: false,
      reason: "Ask a question about an F1 driver, team, race, or season (2023–2025).",
    };
  }

  const lower = prompt.toLowerCase();

  let metric: MetricName = "avg_lap_time";
  let metricMatched = false;

  if (/\b(pit\s*stop|pit\s*lane|pit\b)/i.test(prompt)) {
    metric = "avg_pit_lane_time";
    metricMatched = true;
  } else if (/\bpoints?\s+per\s+(round|race)\b/i.test(prompt)) {
    metric = "points_per_round";
    metricMatched = true;
  } else if (/\bpoints?\b/i.test(prompt)) {
    metric = "points_total";
    metricMatched = true;
  } else if (/\b(wins?|victories)\b/i.test(prompt)) {
    metric = "gp_wins";
    metricMatched = true;
  } else if (/\bpodiums?\b/i.test(prompt)) {
    metric = "gp_podiums";
    metricMatched = true;
  } else if (/\bclean\s+laps?\b|\blap\s+count\b/i.test(prompt)) {
    metric = "clean_laps";
    metricMatched = true;
  } else if (/\b(lap\s*time|pace|speed|faster|slower|average|avg)\b/i.test(prompt)) {
    metric = "avg_lap_time";
    metricMatched = true;
  }

  const usesAntiPattern = /\b(avg\s+of\s+race\s+means|unweighted|race[- ]averaged)\b/i.test(prompt);
  const method = PACE_METRICS.has(metric)
    ? usesAntiPattern
      ? "avg_of_race_means"
      : "weighted"
    : metric === "points_total"
      ? "sum"
      : metric === "points_per_round"
        ? "ratio_of_sums"
        : "count";

  const matchedDrivers = detectDriversWithPos(prompt);
  const matchedTeams = detectTeamsWithPos(prompt);

  const matchedCompounds: string[] = [];
  for (const c of F1_COMPOUNDS) {
    if (new RegExp(`\\b${c}s?\\b`, "i").test(prompt)) matchedCompounds.push(c);
  }
  const matchedWeather = /\bwet|rain\b/i.test(prompt)
    ? "wet"
    : /\bdry\b/i.test(prompt)
      ? "dry"
      : null;

  let matchedCircuit: string | null = null;
  for (const entry of CIRCUIT_ALIASES) {
    if (entry.keywords.some((kw) => new RegExp(`\\b${escapeRe(kw)}\\b`, "i").test(lower))) {
      matchedCircuit = entry.circuit;
      break;
    }
  }

  const seasonMatches = [...prompt.matchAll(/\b(2023|2024|2025)\b/g)].map(
    (m) => Number(m[1]) as F1Season,
  );
  const roundMatch = /\bround\s+(\d{1,2})\b/i.exec(prompt);
  const firstRoundsMatch = /\bfirst\s+(\d{1,2})\s+rounds?\b/i.exec(prompt);
  const stintMatches = [...prompt.matchAll(/\bstint\s+(\d{1,2})\b/gi)].map((m) => Number(m[1]));

  const isVsPrompt = /\b(vs\.?|versus|compared to|against)\b/i.test(prompt);

  let primarySeason: F1Season = seasonMatches[0] ?? 2025;
  let window: F1Window;
  let comparisonWindow: F1Window | undefined;

  if (stintMatches.length >= 2 && roundMatch) {
    const round = Number(roundMatch[1]);
    window = { kind: "stint", season: primarySeason, round, stintNumber: stintMatches[0] ?? 1 };
    comparisonWindow = {
      kind: "stint",
      season: primarySeason,
      round,
      stintNumber: stintMatches[1] ?? 1,
    };
  } else if (stintMatches.length >= 2 && matchedCircuit) {
    const race =
      F1_RACES.find((r) => r.season === primarySeason && r.circuit === matchedCircuit) ??
      F1_RACES.find((r) => r.circuit === matchedCircuit);
    if (race) {
      primarySeason = race.season;
      window = {
        kind: "stint",
        season: race.season,
        round: race.round,
        stintNumber: stintMatches[0] ?? 1,
      };
      comparisonWindow = {
        kind: "stint",
        season: race.season,
        round: race.round,
        stintNumber: stintMatches[1] ?? 1,
      };
    } else {
      window = DEFAULT_F1_WINDOWS.season2025Full;
    }
  } else if (matchedCircuit) {
    const race =
      F1_RACES.find((r) => r.season === primarySeason && r.circuit === matchedCircuit) ??
      F1_RACES.find((r) => r.circuit === matchedCircuit);
    if (race) {
      primarySeason = race.season;
      window = { kind: "rounds", season: race.season, fromRound: race.round, toRound: race.round };
    } else {
      window = {
        kind: "rounds",
        season: primarySeason,
        fromRound: 1,
        toRound: F1_ROUNDS_BY_SEASON[primarySeason],
      };
    }
  } else if (roundMatch) {
    const r = Math.min(F1_ROUNDS_BY_SEASON[primarySeason], Math.max(1, Number(roundMatch[1])));
    window = { kind: "rounds", season: primarySeason, fromRound: r, toRound: r };
  } else if (firstRoundsMatch) {
    const endR = Math.min(
      F1_ROUNDS_BY_SEASON[primarySeason],
      Math.max(1, Number(firstRoundsMatch[1])),
    );
    window = { kind: "rounds", season: primarySeason, fromRound: 1, toRound: endR };
  } else {
    window = {
      kind: "rounds",
      season: primarySeason,
      fromRound: 1,
      toRound: F1_ROUNDS_BY_SEASON[primarySeason],
    };
  }

  if (
    !comparisonWindow &&
    isVsPrompt &&
    matchedDrivers.length < 2 &&
    matchedTeams.length < 2 &&
    (seasonMatches.length >= 2 ||
      /\bprevious\s+season|last\s+season|prior\s+season\b/i.test(prompt))
  ) {
    const baseSeason =
      seasonMatches[1] ?? ((primarySeason === 2023 ? 2023 : primarySeason - 1) as F1Season);
    comparisonWindow = {
      kind: "rounds",
      season: baseSeason,
      fromRound: 1,
      toRound: F1_ROUNDS_BY_SEASON[baseSeason],
    };
  }

  const filters: FilterPredicate[] = [];
  let comparisonFilters: FilterPredicate[] | undefined;

  if (matchedDrivers.length >= 2 && isVsPrompt && matchedDrivers[0] && matchedDrivers[1]) {
    filters.push({ field: "driver_code", op: "eq", value: matchedDrivers[0].code });
    comparisonFilters = [{ field: "driver_code", op: "eq", value: matchedDrivers[1].code }];
  } else if (matchedDrivers.length >= 1) {
    if (matchedDrivers.length === 1 && matchedDrivers[0]) {
      filters.push({ field: "driver_code", op: "eq", value: matchedDrivers[0].code });
    } else {
      filters.push({ field: "driver_code", op: "in", values: matchedDrivers.map((d) => d.code) });
    }
  }

  if (
    !comparisonFilters &&
    matchedDrivers.length === 0 &&
    matchedTeams.length >= 2 &&
    isVsPrompt &&
    matchedTeams[0] &&
    matchedTeams[1]
  ) {
    filters.push({ field: "team_name", op: "eq", value: matchedTeams[0].team });
    comparisonFilters = [{ field: "team_name", op: "eq", value: matchedTeams[1].team }];
  } else if (!comparisonFilters && matchedDrivers.length === 0 && matchedTeams.length >= 1) {
    if (matchedTeams.length === 1 && matchedTeams[0]) {
      filters.push({ field: "team_name", op: "eq", value: matchedTeams[0].team });
    } else {
      filters.push({ field: "team_name", op: "in", values: matchedTeams.map((t) => t.team) });
    }
  }

  if (matchedCompounds.length === 1 && matchedCompounds[0]) {
    filters.push({ field: "compound", op: "eq", value: matchedCompounds[0] });
  } else if (matchedCompounds.length > 1) {
    filters.push({ field: "compound", op: "in", values: matchedCompounds });
  }

  if (matchedWeather) {
    filters.push({ field: "weather", op: "eq", value: matchedWeather });
  }

  if (comparisonFilters && matchedCompounds.length > 0) {
    for (const f of filters) {
      if (f.field === "compound" || f.field === "weather") {
        comparisonFilters.push(f);
      }
    }
  }

  const groupBy: GroupByDimension[] = [];
  if (/\bby\s+compound\b|\bper\s+compound\b/i.test(prompt)) groupBy.push("compound");
  if (/\bby\s+driver\b|\bper\s+driver\b|\bwhich\s+driver\b/i.test(prompt)) {
    groupBy.push("driver_code");
  }
  if (/\bby\s+(team|constructor)\b|\bwhich\s+(team|constructor)\b/i.test(prompt)) {
    groupBy.push("team_name");
  }
  if (/\bby\s+weather\b/i.test(prompt)) groupBy.push("weather");
  if (/\bby\s+circuit\b/i.test(prompt)) groupBy.push("circuit_short_name");

  let warning: string | undefined;
  if (/\bby\s+round\b|\bper\s+round\b/i.test(prompt)) {
    if (comparisonWindow) {
      warning = "Round-by-round breakdown isn't available when comparing different windows.";
    } else {
      groupBy.push("round_number");
    }
  }

  const recognizedAnything =
    metricMatched ||
    matchedDrivers.length > 0 ||
    matchedTeams.length > 0 ||
    matchedCompounds.length > 0 ||
    matchedWeather !== null ||
    matchedCircuit !== null ||
    seasonMatches.length > 0 ||
    roundMatch !== null ||
    stintMatches.length > 0 ||
    groupBy.length > 0;

  if (!recognizedAnything) {
    return {
      ok: false,
      reason:
        'Could not understand that F1 question. Mention a metric (lap time, pit stop, points, wins), a driver or team (e.g. "Lawson vs Tsunoda", "McLaren"), a circuit ("Silverstone", "Dutch GP"), or a season (2023–2025).',
    };
  }

  let orderBy: OrderBy | undefined;
  if (
    /\bfastest|lowest\b/i.test(prompt) &&
    groupBy.length > 0 &&
    !comparisonWindow &&
    !comparisonFilters
  ) {
    orderBy = "value_asc";
  } else if (/\bhighest|most\s+(points|wins)\b/i.test(prompt) && groupBy.length > 0) {
    orderBy = "value_desc";
  }

  const ast = QueryASTSchema.parse({
    metric,
    method,
    window,
    ...(comparisonWindow ? { comparisonWindow } : {}),
    filters,
    ...(comparisonFilters ? { comparisonFilters } : {}),
    groupBy,
    ...(orderBy ? { orderBy } : {}),
  });

  return {
    ok: true,
    ast,
    explanation: `Parsed as ${ast.metric} (${ast.method}) across ${ast.window.kind === "rounds" ? `${ast.window.season} R${ast.window.fromRound}–${ast.window.toRound}` : `${ast.window.season} R${ast.window.round} Stint ${ast.window.stintNumber}`}.`,
    ...(warning ? { warning } : {}),
  };
}
