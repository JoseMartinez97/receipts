import { z } from "zod";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const DateWindowSchema = z
  .object({
    start: z.string().regex(ISO_DATE_RE, "Expected YYYY-MM-DD"),
    end: z.string().regex(ISO_DATE_RE, "Expected YYYY-MM-DD"),
  })
  .refine((w) => w.start <= w.end, {
    message: "Window start must be on or before window end",
  });

export type DateWindow = z.infer<typeof DateWindowSchema>;

export const MetricNameSchema = z.enum([
  "checkout_conversion",
  "shipping_rate",
  "payment_rate",
  "revenue_eur",
  "orders",
  "sessions",
]);
export type MetricName = z.infer<typeof MetricNameSchema>;

/**
 * Supports both valid aggregations (`ratio_of_sums`, `sum`, `count`)
 * and the `avg_of_ratios` anti-pattern so the SQL compiler and Layer-2
 * methodological verifier can evaluate and reject faulty LLM queries.
 */
export const MetricMethodSchema = z.enum(["ratio_of_sums", "avg_of_ratios", "sum", "count"]);
export type MetricMethod = z.infer<typeof MetricMethodSchema>;

export const FilterFieldSchema = z.enum(["market", "device", "product_line"]);
export type FilterField = z.infer<typeof FilterFieldSchema>;

export const GroupByDimensionSchema = z.enum(["market", "device", "product_line", "event_date"]);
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
    values: z.array(z.string().min(1).max(64)).min(1).max(20),
  }),
]);
export type FilterPredicate = z.infer<typeof FilterPredicateSchema>;

export const OrderBySchema = z.enum(["delta_rel_asc", "delta_rel_desc"]);
export type OrderBy = z.infer<typeof OrderBySchema>;

const queryShape = {
  window: DateWindowSchema,
  comparisonWindow: DateWindowSchema.optional(),
  filters: z.array(FilterPredicateSchema).default([]),
  groupBy: z.array(GroupByDimensionSchema).default([]),
  orderBy: OrderBySchema.optional(),
  limit: z.number().int().min(1).max(500).optional(),
};

/**
 * Each metric only accepts the aggregation methods that make sense for it,
 * so nonsense like `sessions` + `ratio_of_sums` (always 1.0) or
 * `revenue_eur` + `ratio_of_sums` (silently revenue per session) cannot be
 * expressed. `avg_of_ratios` stays legal for ratio metrics on purpose: it is
 * a plausible-looking mistake that the Layer-2 linter must catch.
 */
export const QueryASTSchema = z
  .discriminatedUnion("metric", [
    z.object({
      metric: z.enum(["checkout_conversion", "shipping_rate", "payment_rate"]),
      method: z.enum(["ratio_of_sums", "avg_of_ratios"]),
      ...queryShape,
    }),
    z.object({ metric: z.literal("revenue_eur"), method: z.literal("sum"), ...queryShape }),
    z.object({ metric: z.literal("orders"), method: z.literal("sum"), ...queryShape }),
    z.object({ metric: z.literal("sessions"), method: z.literal("count"), ...queryShape }),
  ])
  .refine((ast) => !(ast.comparisonWindow && ast.groupBy.includes("event_date")), {
    message:
      "Cannot group by event_date when comparing two time windows (the dates do not overlap to join).",
    path: ["groupBy"],
  });

/** A validated AST (defaults applied). */
export type QueryAST = z.infer<typeof QueryASTSchema>;
/** What callers may pass in before validation (`filters`/`groupBy` optional). */
export type QueryASTInput = z.input<typeof QueryASTSchema>;

export const RATIO_METRICS: ReadonlySet<MetricName> = new Set([
  "checkout_conversion",
  "shipping_rate",
  "payment_rate",
]);

export function windowLengthDays(window: DateWindow): number {
  const startMs = Date.parse(`${window.start}T00:00:00Z`);
  const endMs = Date.parse(`${window.end}T00:00:00Z`);
  return Math.round((endMs - startMs) / 86_400_000) + 1;
}

export function windowsOverlap(a: DateWindow, b: DateWindow): boolean {
  return a.start <= b.end && b.start <= a.end;
}
