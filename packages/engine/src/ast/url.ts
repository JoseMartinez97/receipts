import {
  DEFAULT_F1_WINDOWS,
  type F1Window,
  type FilterField,
  FilterFieldSchema,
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

function serializeWindowParams(params: URLSearchParams, prefix: string, win: F1Window): void {
  params.set(`${prefix}kind`, win.kind);
  params.set(`${prefix}season`, String(win.season));
  if (win.kind === "rounds") {
    params.set(`${prefix}from`, String(win.fromRound));
    params.set(`${prefix}to`, String(win.toRound));
  } else {
    params.set(`${prefix}round`, String(win.round));
    params.set(`${prefix}stint`, String(win.stintNumber));
  }
}

function parseWindowParams(params: URLSearchParams, prefix: string): F1Window | null {
  const kind = params.get(`${prefix}kind`);
  const season = Number(params.get(`${prefix}season`));
  if (kind === "rounds" && (season === 2023 || season === 2024 || season === 2025)) {
    const fromRound = Number(params.get(`${prefix}from`) ?? "1");
    const toRound = Number(params.get(`${prefix}to`) ?? (season === 2023 ? "22" : "24"));
    return { kind: "rounds", season, fromRound, toRound };
  }
  if (kind === "stint" && (season === 2023 || season === 2024 || season === 2025)) {
    const round = Number(params.get(`${prefix}round`) ?? "1");
    const stintNumber = Number(params.get(`${prefix}stint`) ?? "1");
    return { kind: "stint", season, round, stintNumber };
  }
  return null;
}

function serializeFilterGroup(
  params: URLSearchParams,
  prefix: string,
  filters: readonly FilterPredicate[],
): void {
  for (const filter of filters) {
    const val = filter.op === "in" ? filter.values.join(",") : filter.value;
    params.set(`${prefix}${filter.field}`, val);
  }
}

function parseFilterGroup(params: URLSearchParams, prefix: string): FilterPredicate[] {
  const fields: readonly FilterField[] = [
    "driver_code",
    "team_name",
    "compound",
    "weather",
    "circuit_short_name",
    "session_name",
  ];
  const filters: FilterPredicate[] = [];
  for (const field of fields) {
    if (!FilterFieldSchema.safeParse(field).success) continue;
    const raw = params.get(`${prefix}${field}`)?.trim();
    if (!raw) continue;
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (parts.length === 1 && parts[0] !== undefined) {
      filters.push({ field, op: "eq", value: parts[0] });
    } else if (parts.length > 1) {
      filters.push({ field, op: "in", values: parts });
    }
  }
  return filters;
}

/**
 * Serializes an F1 QueryAST and UI surface mode into readable URLSearchParams.
 */
export function serializeQueryStateToParams(
  rawAst: QueryASTInput,
  options: { readonly surface?: UrlSurfaceMode; readonly question?: string } = {},
): URLSearchParams {
  const ast = QueryASTSchema.parse(rawAst);
  const params = new URLSearchParams();

  params.set("metric", ast.metric);
  params.set("method", ast.method);
  serializeWindowParams(params, "w_", ast.window);

  if (ast.comparisonWindow) {
    serializeWindowParams(params, "cw_", ast.comparisonWindow);
  }

  serializeFilterGroup(params, "f_", ast.filters);

  if (ast.comparisonFilters && ast.comparisonFilters.length > 0) {
    serializeFilterGroup(params, "cf_", ast.comparisonFilters);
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

/**
 * Reconstructs a validated F1 QueryAST + surface mode from URLSearchParams.
 */
export function deserializeQueryStateFromParams(
  params: URLSearchParams,
): SerializedQueryState | null {
  const metric = params.get("metric");
  const method = params.get("method");
  if (!metric || !method) return null;

  const window = parseWindowParams(params, "w_") ?? DEFAULT_F1_WINDOWS.season2025Full;
  const comparisonWindow = parseWindowParams(params, "cw_");
  const filters = parseFilterGroup(params, "f_");
  const comparisonFilters = parseFilterGroup(params, "cf_");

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
    window,
    filters,
    groupBy,
  };

  if (comparisonWindow) {
    candidate["comparisonWindow"] = comparisonWindow;
  }
  if (comparisonFilters.length > 0) {
    candidate["comparisonFilters"] = comparisonFilters;
  }

  const orderByRaw = params.get("orderBy");
  if (orderByRaw) {
    const parsedOrder = OrderBySchema.safeParse(orderByRaw.trim());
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
