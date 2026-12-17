import { z } from "zod";
import { F1_ROUNDS_BY_SEASON, type F1Season } from "../dataset/f1.js";

export const F1SeasonNumberSchema = z.union([z.literal(2023), z.literal(2024), z.literal(2025)]);

const RoundsWindowObjectSchema = z.object({
  kind: z.literal("rounds"),
  season: F1SeasonNumberSchema,
  fromRound: z.number().int().min(1).max(24),
  toRound: z.number().int().min(1).max(24),
});

export const RoundsWindowSchema = RoundsWindowObjectSchema.refine((w) => w.fromRound <= w.toRound, {
  message: "fromRound must be on or before toRound",
});

export const StintWindowSchema = z.object({
  kind: z.literal("stint"),
  season: F1SeasonNumberSchema,
  round: z.number().int().min(1).max(24),
  stintNumber: z.number().int().min(1).max(10),
});

export const F1WindowSchema = z
  .discriminatedUnion("kind", [RoundsWindowObjectSchema, StintWindowSchema])
  .refine((w) => w.kind !== "rounds" || w.fromRound <= w.toRound, {
    message: "fromRound must be on or before toRound",
  });

export type RoundsWindow = z.infer<typeof RoundsWindowSchema>;
export type StintWindow = z.infer<typeof StintWindowSchema>;
export type F1Window = z.infer<typeof F1WindowSchema>;

export const MetricNameSchema = z.enum([
  "avg_lap_time",
  "avg_pit_lane_time",
  "points_total",
  "points_per_round",
  "gp_wins",
  "gp_podiums",
  "clean_laps",
]);
export type MetricName = z.infer<typeof MetricNameSchema>;

/**
 * Valid aggregations (`weighted`, `ratio_of_sums`, `sum`, `count`) alongside the
 * `avg_of_race_means` anti-pattern (averaging per-race means instead of weighting
 * by lap/stop count) so Layer 2 catches it deterministically.
 */
export const MetricMethodSchema = z.enum([
  "weighted",
  "avg_of_race_means",
  "ratio_of_sums",
  "sum",
  "count",
]);
export type MetricMethod = z.infer<typeof MetricMethodSchema>;

export const FilterFieldSchema = z.enum([
  "driver_code",
  "team_name",
  "compound",
  "weather",
  "circuit_short_name",
  "session_name",
]);
export type FilterField = z.infer<typeof FilterFieldSchema>;

export const GroupByDimensionSchema = z.enum([
  "driver_code",
  "team_name",
  "compound",
  "weather",
  "circuit_short_name",
  "round_number",
  "season",
  "session_name",
]);
export type GroupByDimension = z.infer<typeof GroupByDimensionSchema>;

export const FilterPredicateSchema = z.discriminatedUnion("op", [
  z.object({
    field: FilterFieldSchema,
    op: z.literal("eq"),
    value: z.string().min(1).max(64),
  }),
  z.object({
    field: FilterFieldSchema,
    op: z.literal("neq"),
    value: z.string().min(1).max(64),
  }),
  z.object({
    field: FilterFieldSchema,
    op: z.literal("in"),
    values: z.array(z.string().min(1).max(64)).min(1).max(30),
  }),
]);
export type FilterPredicate = z.infer<typeof FilterPredicateSchema>;

export const OrderBySchema = z.enum(["delta_abs_asc", "delta_abs_desc", "value_asc", "value_desc"]);
export type OrderBy = z.infer<typeof OrderBySchema>;

const queryShape = {
  window: F1WindowSchema,
  comparisonWindow: F1WindowSchema.optional(),
  filters: z.array(FilterPredicateSchema).default([]),
  comparisonFilters: z.array(FilterPredicateSchema).optional(),
  groupBy: z.array(GroupByDimensionSchema).default([]),
  orderBy: OrderBySchema.optional(),
  limit: z.number().int().min(1).max(500).optional(),
};

const RESULTS_METRICS: ReadonlySet<MetricName> = new Set([
  "points_total",
  "points_per_round",
  "gp_wins",
  "gp_podiums",
]);

const LAP_ONLY_DIMENSIONS: ReadonlySet<FilterField | GroupByDimension> = new Set([
  "compound",
  "weather",
]);

export const PACE_METRICS: ReadonlySet<MetricName> = new Set(["avg_lap_time", "avg_pit_lane_time"]);
export const TIMING_METRICS: ReadonlySet<MetricName> = new Set([
  "avg_lap_time",
  "avg_pit_lane_time",
  "points_per_round",
]);

/**
 * Discriminated union by `metric`: every F1 metric only permits coherent
 * aggregation methods, table-compatible filters/groupings, and valid windows.
 */
export const QueryASTSchema = z
  .discriminatedUnion("metric", [
    z.object({
      metric: z.enum(["avg_lap_time", "avg_pit_lane_time"]),
      method: z.enum(["weighted", "avg_of_race_means"]),
      ...queryShape,
    }),
    z.object({ metric: z.literal("points_total"), method: z.literal("sum"), ...queryShape }),
    z.object({
      metric: z.literal("points_per_round"),
      method: z.literal("ratio_of_sums"),
      ...queryShape,
    }),
    z.object({
      metric: z.enum(["gp_wins", "gp_podiums", "clean_laps"]),
      method: z.literal("count"),
      ...queryShape,
    }),
  ])
  .refine(
    (ast) =>
      !(
        ast.comparisonWindow &&
        (ast.window.kind !== "rounds" ||
          ast.comparisonWindow.kind !== "rounds" ||
          ast.window.season !== ast.comparisonWindow.season ||
          ast.window.fromRound !== ast.comparisonWindow.fromRound ||
          ast.window.toRound !== ast.comparisonWindow.toRound) &&
        ast.groupBy.includes("round_number")
      ),
    {
      message:
        "Cannot group by round_number when comparing two different round windows (rounds do not align to join).",
      path: ["groupBy"],
    },
  )
  .refine(
    (ast) => {
      if (
        ast.window.kind === "stint" &&
        ast.metric !== "avg_lap_time" &&
        ast.metric !== "clean_laps"
      ) {
        return false;
      }
      if (
        ast.comparisonWindow?.kind === "stint" &&
        ast.metric !== "avg_lap_time" &&
        ast.metric !== "clean_laps"
      ) {
        return false;
      }
      return true;
    },
    {
      message: "Stint windows are only supported on lap metrics (avg_lap_time, clean_laps).",
      path: ["window"],
    },
  )
  .refine(
    (ast) => {
      if (!RESULTS_METRICS.has(ast.metric)) return true;
      const allFields = [
        ...ast.filters.map((f) => f.field),
        ...(ast.comparisonFilters ?? []).map((f) => f.field),
        ...ast.groupBy,
      ];
      return !allFields.some((f) => LAP_ONLY_DIMENSIONS.has(f));
    },
    {
      message: "Compound and weather filters/dimensions are only available on lap metrics.",
      path: ["filters"],
    },
  );

export type QueryAST = z.infer<typeof QueryASTSchema>;
export type QueryASTInput = z.input<typeof QueryASTSchema>;

export function roundsWindowLength(w: RoundsWindow): number {
  const seasonCap = F1_ROUNDS_BY_SEASON[w.season as F1Season];
  const boundedEnd = Math.min(w.toRound, seasonCap);
  const boundedStart = Math.min(w.fromRound, seasonCap);
  return Math.max(0, boundedEnd - boundedStart + 1);
}

export function windowsOverlap(a: F1Window, b: F1Window): boolean {
  if (a.kind === "rounds" && b.kind === "rounds") {
    return a.season === b.season && a.fromRound <= b.toRound && b.fromRound <= a.toRound;
  }
  if (a.kind === "stint" && b.kind === "stint") {
    return a.season === b.season && a.round === b.round && a.stintNumber === b.stintNumber;
  }
  if (a.kind === "rounds" && b.kind === "stint") {
    return a.season === b.season && b.round >= a.fromRound && b.round <= a.toRound;
  }
  if (a.kind === "stint" && b.kind === "rounds") {
    return a.season === b.season && a.round >= b.fromRound && a.round <= b.toRound;
  }
  return false;
}

export const DEFAULT_F1_WINDOWS = {
  season2025Full: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 } as const,
  season2024Full: { kind: "rounds", season: 2024, fromRound: 1, toRound: 24 } as const,
  season2023Full: { kind: "rounds", season: 2023, fromRound: 1, toRound: 22 } as const,
};
