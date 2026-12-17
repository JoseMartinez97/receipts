import {
  F1_COMPOUNDS,
  F1_DRIVERS,
  F1_RACES,
  F1_ROUNDS_BY_SEASON,
  F1_SEASONS,
  F1_TEAMS,
  F1_WEATHER_CONDITIONS,
  type F1Season,
  type F1Window,
  type FilterField,
  type FilterPredicate,
  type GroupByDimension,
  type MetricName,
  PACE_METRICS,
  type QueryAST,
  QueryASTSchema,
} from "@receipts/engine";
import { formatDriverLabel, METRIC_LABELS } from "../format.js";

interface QuerySentenceProps {
  readonly ast: QueryAST;
  readonly onChange: (next: QueryAST) => void;
}

const RESULTS_METRICS: ReadonlySet<MetricName> = new Set([
  "points_total",
  "points_per_round",
  "gp_wins",
  "gp_podiums",
]);

function getFilterValue(
  filters: readonly FilterPredicate[] | undefined,
  field: FilterField,
): string {
  const match = filters?.find((f) => f.field === field);
  if (!match) return "ALL";
  return match.op === "in" ? (match.values[0] ?? "ALL") : match.value;
}

function upsertFilter(
  filters: readonly FilterPredicate[],
  field: FilterField,
  value: string,
): FilterPredicate[] {
  const rest = filters.filter((f) => f.field !== field);
  if (value === "ALL") return rest;
  return [...rest, { field, op: "eq", value }];
}

function defaultMethodForMetric(metric: MetricName): QueryAST["method"] {
  if (PACE_METRICS.has(metric)) return "weighted";
  if (metric === "points_total") return "sum";
  if (metric === "points_per_round") return "ratio_of_sums";
  return "count";
}

function rebuildAst(
  current: QueryAST,
  patch: {
    metric?: MetricName;
    method?: "weighted" | "avg_of_race_means";
    window?: F1Window;
    comparisonWindow?: F1Window | null;
    filters?: FilterPredicate[];
    comparisonFilters?: FilterPredicate[] | null;
    groupBy?: GroupByDimension[];
  },
): QueryAST {
  const metric = patch.metric ?? current.metric;
  let window = patch.window ?? current.window;
  let comparisonWindow =
    patch.comparisonWindow === null
      ? undefined
      : (patch.comparisonWindow ?? current.comparisonWindow);

  // If switching away from lap metrics, normalize stint windows back to rounds and drop lap-only filters/groupBy
  if (metric !== "avg_lap_time" && metric !== "clean_laps" && window.kind === "stint") {
    window = {
      kind: "rounds",
      season: window.season,
      fromRound: window.round,
      toRound: window.round,
    };
  }
  if (metric !== "avg_lap_time" && metric !== "clean_laps" && comparisonWindow?.kind === "stint") {
    comparisonWindow = {
      kind: "rounds",
      season: comparisonWindow.season,
      fromRound: comparisonWindow.round,
      toRound: comparisonWindow.round,
    };
  }

  const rawFilters = patch.filters ?? current.filters;
  const filters = RESULTS_METRICS.has(metric)
    ? rawFilters.filter((f) => f.field !== "compound" && f.field !== "weather")
    : rawFilters;

  const rawCompFilters =
    patch.comparisonFilters === null
      ? undefined
      : (patch.comparisonFilters ?? current.comparisonFilters);
  const comparisonFilters =
    rawCompFilters && rawCompFilters.length > 0
      ? RESULTS_METRICS.has(metric)
        ? rawCompFilters.filter((f) => f.field !== "compound" && f.field !== "weather")
        : rawCompFilters
      : undefined;

  let groupBy = patch.groupBy ?? current.groupBy;
  if (RESULTS_METRICS.has(metric)) {
    groupBy = groupBy.filter((g) => g !== "compound" && g !== "weather");
  }
  if (
    comparisonWindow &&
    groupBy.includes("round_number") &&
    (window.kind !== "rounds" ||
      comparisonWindow.kind !== "rounds" ||
      window.season !== comparisonWindow.season ||
      window.fromRound !== comparisonWindow.fromRound ||
      window.toRound !== comparisonWindow.toRound)
  ) {
    groupBy = groupBy.filter((g) => g !== "round_number");
  }

  const shared = {
    window,
    ...(comparisonWindow ? { comparisonWindow } : {}),
    filters,
    ...(comparisonFilters ? { comparisonFilters } : {}),
    groupBy,
  };

  if (metric === "avg_lap_time" || metric === "avg_pit_lane_time") {
    const method =
      patch.method ??
      (current.method === "avg_of_race_means" && patch.metric === undefined
        ? "avg_of_race_means"
        : "weighted");
    return QueryASTSchema.parse({ metric, method, ...shared });
  }
  if (metric === "points_total") {
    return QueryASTSchema.parse({ metric, method: "sum", ...shared });
  }
  if (metric === "points_per_round") {
    return QueryASTSchema.parse({ metric, method: "ratio_of_sums", ...shared });
  }
  return QueryASTSchema.parse({
    metric,
    method: defaultMethodForMetric(metric) as "count",
    ...shared,
  });
}

export function QuerySentence({ ast, onChange }: QuerySentenceProps) {
  const driverVal = getFilterValue(ast.filters, "driver_code");
  const rivalVal = getFilterValue(ast.comparisonFilters, "driver_code");
  const teamVal = getFilterValue(ast.filters, "team_name");
  const compoundVal = getFilterValue(ast.filters, "compound");
  const weatherVal = getFilterValue(ast.filters, "weather");
  const groupByVal = ast.groupBy[0] ?? "NONE";
  const isPace = PACE_METRICS.has(ast.metric);
  const isResultsMetric = RESULTS_METRICS.has(ast.metric);

  const season: F1Season = ast.window.season;
  const maxSeasonRound = F1_ROUNDS_BY_SEASON[season];
  const seasonRaces = F1_RACES.filter((r) => r.season === season);
  const roundSelection =
    ast.window.kind === "stint"
      ? `STINT:${ast.window.round}:${ast.window.stintNumber}`
      : ast.window.fromRound === 1 && ast.window.toRound === maxSeasonRound
        ? "FULL"
        : ast.window.fromRound === ast.window.toRound
          ? `R:${ast.window.fromRound}`
          : `RANGE:${ast.window.fromRound}:${ast.window.toRound}`;

  const isComparingPriorSeason = Boolean(ast.comparisonWindow && !ast.comparisonFilters);
  const hasUnequalRounds =
    Boolean(ast.comparisonWindow) &&
    (ast.window.kind !== "rounds" ||
      ast.comparisonWindow?.kind !== "rounds" ||
      ast.window.season !== ast.comparisonWindow.season ||
      ast.window.fromRound !== ast.comparisonWindow.fromRound ||
      ast.window.toRound !== ast.comparisonWindow.toRound);

  function handleSeasonChange(nextSeason: F1Season) {
    const nextMax = F1_ROUNDS_BY_SEASON[nextSeason];
    const nextWindow: F1Window =
      ast.window.kind === "rounds"
        ? {
            kind: "rounds",
            season: nextSeason,
            fromRound: Math.min(ast.window.fromRound, nextMax),
            toRound:
              ast.window.toRound >= F1_ROUNDS_BY_SEASON[season]
                ? nextMax
                : Math.min(ast.window.toRound, nextMax),
          }
        : { kind: "rounds", season: nextSeason, fromRound: 1, toRound: nextMax };
    onChange(rebuildAst(ast, { window: nextWindow, comparisonWindow: null }));
  }

  function handleRoundScopeChange(val: string) {
    if (val === "FULL") {
      onChange(
        rebuildAst(ast, {
          window: { kind: "rounds", season, fromRound: 1, toRound: maxSeasonRound },
          comparisonWindow: null,
        }),
      );
      return;
    }
    if (val === "FIRST12") {
      onChange(
        rebuildAst(ast, {
          window: { kind: "rounds", season, fromRound: 1, toRound: Math.min(12, maxSeasonRound) },
        }),
      );
      return;
    }
    if (val.startsWith("R:")) {
      const r = Number(val.slice(2));
      onChange(
        rebuildAst(ast, {
          window: { kind: "rounds", season, fromRound: r, toRound: r },
          comparisonWindow: null,
        }),
      );
    }
  }

  const groupDimensions: readonly GroupByDimension[] = isResultsMetric
    ? ["driver_code", "team_name", "round_number", "season", "session_name"]
    : [
        "compound",
        "driver_code",
        "team_name",
        "weather",
        "circuit_short_name",
        "round_number",
        "season",
      ];

  return (
    <section className="card" aria-label="Editable query sentence">
      <p className="card-label">Editable F1 Telemetry Query</p>
      <div className="sentence">
        <span className="sentence-text">Show</span>
        <select
          aria-label="Metric"
          className="sentence-select"
          value={ast.metric}
          onChange={(e) => onChange(rebuildAst(ast, { metric: e.target.value as MetricName }))}
        >
          {(Object.keys(METRIC_LABELS) as MetricName[]).map((m) => (
            <option key={m} value={m}>
              {METRIC_LABELS[m]}
            </option>
          ))}
        </select>

        {isPace && (
          <>
            <span className="sentence-text">via</span>
            <select
              aria-label="Aggregation method"
              className="sentence-select"
              value={ast.method}
              onChange={(e) =>
                onChange(
                  rebuildAst(ast, {
                    method: e.target.value as "weighted" | "avg_of_race_means",
                  }),
                )
              }
            >
              <option value="weighted">weighted lap/stop average</option>
              <option value="avg_of_race_means">avg of race means (anti-pattern)</option>
            </select>
          </>
        )}

        <span className="sentence-text">for</span>
        <select
          aria-label="Driver"
          className="sentence-select"
          value={driverVal}
          onChange={(e) =>
            onChange(
              rebuildAst(ast, {
                filters: upsertFilter(ast.filters, "driver_code", e.target.value),
              }),
            )
          }
        >
          <option value="ALL">all drivers</option>
          {F1_DRIVERS.map((d) => (
            <option key={d.code} value={d.code}>
              {formatDriverLabel(d.code)}
            </option>
          ))}
        </select>

        {driverVal !== "ALL" && (
          <>
            <span className="sentence-text">vs</span>
            <select
              aria-label="Rival driver comparison"
              className="sentence-select"
              value={rivalVal}
              onChange={(e) => {
                const v = e.target.value;
                onChange(
                  rebuildAst(ast, {
                    comparisonFilters:
                      v === "NONE" ? null : [{ field: "driver_code", op: "eq", value: v }],
                    ...(v === "NONE" ? {} : { comparisonWindow: null }),
                  }),
                );
              }}
            >
              <option value="NONE">no rival (solo)</option>
              {F1_DRIVERS.filter((d) => d.code !== driverVal).map((d) => (
                <option key={d.code} value={d.code}>
                  {formatDriverLabel(d.code)}
                </option>
              ))}
            </select>
          </>
        )}

        <span className="sentence-text">team</span>
        <select
          aria-label="Team"
          className="sentence-select"
          value={teamVal}
          onChange={(e) =>
            onChange(
              rebuildAst(ast, { filters: upsertFilter(ast.filters, "team_name", e.target.value) }),
            )
          }
        >
          <option value="ALL">all constructors</option>
          {F1_TEAMS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        {!isResultsMetric && ast.metric !== "avg_pit_lane_time" && (
          <>
            <span className="sentence-text">on</span>
            <select
              aria-label="Tyre compound"
              className="sentence-select"
              value={compoundVal}
              onChange={(e) =>
                onChange(
                  rebuildAst(ast, {
                    filters: upsertFilter(ast.filters, "compound", e.target.value),
                  }),
                )
              }
            >
              <option value="ALL">all compounds</option>
              {F1_COMPOUNDS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <span className="sentence-text">weather</span>
            <select
              aria-label="Weather condition"
              className="sentence-select"
              value={weatherVal}
              onChange={(e) =>
                onChange(
                  rebuildAst(ast, {
                    filters: upsertFilter(ast.filters, "weather", e.target.value),
                  }),
                )
              }
            >
              <option value="ALL">dry + wet</option>
              {F1_WEATHER_CONDITIONS.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </>
        )}

        <span className="sentence-text">in</span>
        <select
          aria-label="Season"
          className="sentence-select"
          value={season}
          onChange={(e) => handleSeasonChange(Number(e.target.value) as F1Season)}
        >
          {F1_SEASONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          aria-label="Race or round range"
          className="sentence-select"
          value={roundSelection === "RANGE:1:12" ? "FIRST12" : roundSelection}
          onChange={(e) => handleRoundScopeChange(e.target.value)}
        >
          <option value="FULL">all {maxSeasonRound} rounds</option>
          <option value="FIRST12">first 12 rounds (R1–R12)</option>
          {ast.window.kind === "stint" && (
            <option value={roundSelection}>
              R{ast.window.round} · Stint {ast.window.stintNumber}
            </option>
          )}
          {seasonRaces.map((r) => (
            <option key={`${r.season}-${r.round}`} value={`R:${r.round}`}>
              R{r.round} · {r.circuit} ({r.name.replace(" Grand Prix", "")})
            </option>
          ))}
        </select>

        {!ast.comparisonFilters && season > 2023 && (
          <button
            type="button"
            className="sentence-toggle"
            aria-pressed={isComparingPriorSeason}
            onClick={() => {
              if (isComparingPriorSeason) {
                onChange(rebuildAst(ast, { comparisonWindow: null }));
              } else {
                const prior = (season - 1) as F1Season;
                onChange(
                  rebuildAst(ast, {
                    comparisonWindow: {
                      kind: "rounds",
                      season: prior,
                      fromRound: 1,
                      toRound: F1_ROUNDS_BY_SEASON[prior],
                    },
                  }),
                );
              }
            }}
          >
            {isComparingPriorSeason
              ? `✓ vs ${season - 1} full season`
              : `+ compare vs ${season - 1}`}
          </button>
        )}

        <span className="sentence-text">grouped by</span>
        <select
          aria-label="Group by dimension"
          className="sentence-select"
          value={groupByVal}
          onChange={(e) => {
            const val = e.target.value;
            onChange(
              rebuildAst(ast, {
                groupBy: val === "NONE" ? [] : [val as GroupByDimension],
              }),
            );
          }}
        >
          <option value="NONE">scalar summary (prints receipt)</option>
          {groupDimensions.map((dim) => (
            <option key={dim} value={dim} disabled={dim === "round_number" && hasUnequalRounds}>
              {dim.replaceAll("_", " ")}
              {dim === "round_number" && hasUnequalRounds ? " (unavailable across windows)" : ""}
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}
