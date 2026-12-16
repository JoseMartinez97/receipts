import { DATASET_WINDOWS } from "../dataset/schema.js";
import {
  type FilterPredicate,
  type GroupByDimension,
  GroupByDimensionSchema,
  OrderBySchema,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
} from "./schema.js";

export type UrlSurfaceMode = "receipt" | "compact";

export interface SerializedQueryState {
  readonly ast: QueryAST;
  readonly surface: UrlSurfaceMode;
  readonly question?: string;
}

/**
 * Serializes a QueryAST and UI surface mode into readable URLSearchParams
 * so any view or receipt can be shared via a plain link.
 */
export function serializeQueryStateToParams(
  rawAst: QueryASTInput,
  options: { readonly surface?: UrlSurfaceMode; readonly question?: string } = {},
): URLSearchParams {
  const ast = QueryASTSchema.parse(rawAst);
  const params = new URLSearchParams();

  params.set("metric", ast.metric);
  params.set("method", ast.method);
  params.set("start", ast.window.start);
  params.set("end", ast.window.end);

  if (ast.comparisonWindow) {
    params.set("cStart", ast.comparisonWindow.start);
    params.set("cEnd", ast.comparisonWindow.end);
  }

  for (const filter of ast.filters) {
    const val = filter.op === "in" ? filter.values.join(",") : filter.value;
    params.set(filter.field, val);
  }

  if (ast.groupBy.length > 0) {
    params.set("groupBy", ast.groupBy.join(","));
  }

  if (ast.orderBy) {
    params.set("orderBy", ast.orderBy);
  }

  if (options.surface && options.surface !== "receipt") {
    params.set("surface", options.surface);
  }

  if (options.question && options.question.trim().length > 0) {
    params.set("q", options.question.trim());
  }

  return params;
}

function parseFilterParam(
  params: URLSearchParams,
  field: "market" | "device" | "product_line",
): FilterPredicate | null {
  const raw = params.get(field)?.trim();
  if (!raw) return null;
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (parts.length === 0) return null;
  if (parts.length === 1 && parts[0] !== undefined) {
    return { field, op: "eq", value: parts[0] };
  }
  return { field, op: "in", values: parts };
}

/**
 * Reconstructs a validated QueryAST + surface mode from URLSearchParams.
 * Returns null if the URL does not contain a valid query specification.
 */
export function deserializeQueryStateFromParams(
  params: URLSearchParams,
): SerializedQueryState | null {
  const metric = params.get("metric");
  const method = params.get("method");
  if (!metric || !method) return null;

  const start = params.get("start") ?? DATASET_WINDOWS.current.start;
  const end = params.get("end") ?? DATASET_WINDOWS.current.end;
  const cStart = params.get("cStart");
  const cEnd = params.get("cEnd");

  const filters: FilterPredicate[] = [];
  for (const field of ["market", "device", "product_line"] as const) {
    const pred = parseFilterParam(params, field);
    if (pred) filters.push(pred);
  }

  const groupByRaw = params.get("groupBy");
  const groupBy: GroupByDimension[] = [];
  if (groupByRaw) {
    for (const part of groupByRaw.split(",")) {
      const parsed = GroupByDimensionSchema.safeParse(part.trim());
      if (parsed.success && !groupBy.includes(parsed.data)) {
        groupBy.push(parsed.data);
      }
    }
  }

  const candidate: Record<string, unknown> = {
    metric,
    method,
    window: { start, end },
    filters,
    groupBy,
  };
  if (cStart && cEnd) {
    candidate["comparisonWindow"] = { start: cStart, end: cEnd };
  }
  const orderByRaw = params.get("orderBy");
  if (orderByRaw) {
    const parsedOrder = OrderBySchema.safeParse(orderByRaw);
    if (parsedOrder.success) {
      candidate["orderBy"] = parsedOrder.data;
    }
  }

  const parsedAst = QueryASTSchema.safeParse(candidate);
  if (!parsedAst.success) return null;

  const surface: UrlSurfaceMode = params.get("surface") === "compact" ? "compact" : "receipt";
  const question = params.get("q")?.trim();

  return {
    ast: parsedAst.data,
    surface,
    ...(question ? { question } : {}),
  };
}
