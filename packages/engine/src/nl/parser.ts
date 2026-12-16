import {
  type FilterPredicate,
  type GroupByDimension,
  type MetricName,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
} from "../ast/schema.js";
import {
  DATASET_WINDOWS,
  type DeviceType,
  type MarketCode,
  type ProductLine,
} from "../dataset/schema.js";

export type NLParseResult =
  | {
      readonly ok: true;
      readonly ast: QueryAST;
      readonly matchedTokens: readonly string[];
      readonly summary: string;
      readonly warning?: string;
    }
  | {
      readonly ok: false;
      readonly input: string;
      readonly reason: string;
    };

/**
 * Country names match case-insensitively; 2-letter ISO codes only match as
 * standalone UPPERCASE words so English words like "at", "it", and "be"
 * are never mistaken for Austria, Italy, or Belgium.
 */
const MARKET_PATTERNS: ReadonlyArray<{
  readonly code: MarketCode;
  readonly nameRe: RegExp;
  readonly codeRe: RegExp;
}> = [
  { code: "DE", nameRe: /\b(germany|german)\b/i, codeRe: /\bDE\b/ },
  { code: "ES", nameRe: /\b(spain|spanish|valencia)\b/i, codeRe: /\bES\b/ },
  { code: "FR", nameRe: /\b(france|french)\b/i, codeRe: /\bFR\b/ },
  { code: "IT", nameRe: /\b(italy|italian)\b/i, codeRe: /\bIT\b/ },
  { code: "NL", nameRe: /\b(netherlands|dutch)\b/i, codeRe: /\bNL\b/ },
  { code: "BE", nameRe: /\b(belgium|belgian)\b/i, codeRe: /\bBE\b/ },
  { code: "AT", nameRe: /\b(austria|austrian)\b/i, codeRe: /\bAT\b/ },
  { code: "PT", nameRe: /\b(portugal|portuguese)\b/i, codeRe: /\bPT\b/ },
  { code: "SE", nameRe: /\b(sweden|swedish)\b/i, codeRe: /\bSE\b/ },
  { code: "PL", nameRe: /\b(poland|polish)\b/i, codeRe: /\bPL\b/ },
];

const PRODUCT_PATTERNS: ReadonlyArray<{ readonly line: ProductLine; readonly re: RegExp }> = [
  { line: "polished_steel", re: /\b(polished[\s_-]?steel|steel)\b/i },
  { line: "enameled", re: /\b(enameled|enamel)\b/i },
  { line: "burner_kit", re: /\b(burner[\s_-]?kit|burner)\b/i },
  { line: "accessories", re: /\b(accessories|accessory)\b/i },
];

function detectExplicitMetric(text: string, matched: string[]): MetricName | null {
  if (/\b(revenue|sales|eur|euros|gmv)\b/i.test(text)) {
    matched.push("metric:revenue_eur");
    return "revenue_eur";
  }
  if (/\b(shipping|delivery)\b/i.test(text)) {
    matched.push("metric:shipping_rate");
    return "shipping_rate";
  }
  if (/\b(payment|pay)\b/i.test(text)) {
    matched.push("metric:payment_rate");
    return "payment_rate";
  }
  if (/\b(orders|purchases|completed)\b/i.test(text)) {
    matched.push("metric:orders");
    return "orders";
  }
  if (/\b(sessions|traffic|visits|visitors)\b/i.test(text)) {
    matched.push("metric:sessions");
    return "sessions";
  }
  if (/\b(conversion|cvr|checkout)\b/i.test(text)) {
    matched.push("metric:checkout_conversion");
    return "checkout_conversion";
  }
  return null;
}

function buildTypedAst(
  metric: MetricName,
  base: {
    window: QueryAST["window"];
    comparisonWindow?: QueryAST["comparisonWindow"];
    orderBy?: QueryAST["orderBy"];
    filters: FilterPredicate[];
    groupBy: GroupByDimension[];
  },
): QueryASTInput {
  switch (metric) {
    case "checkout_conversion":
    case "shipping_rate":
    case "payment_rate":
      return { metric, method: "ratio_of_sums", ...base };
    case "revenue_eur":
      return { metric, method: "sum", ...base };
    case "orders":
      return { metric, method: "sum", ...base };
    case "sessions":
      return { metric, method: "count", ...base };
  }
}

export const DEFAULT_DEMO_QUESTION = "Why did checkout conversion drop in Germany?";

/**
 * Deterministic, zero-network English natural-language to QueryAST translator.
 * Returns `{ ok: false }` when no metric, filter, or grouping dimension is recognized.
 */
export function parseNaturalLanguageToAst(rawInput: string): NLParseResult {
  const text = rawInput.trim();
  const matched: string[] = [];

  const explicitMetric = detectExplicitMetric(text, matched);
  const filters: FilterPredicate[] = [];
  const groupBy: GroupByDimension[] = [];

  // Markets
  const markets = MARKET_PATTERNS.filter((m) => m.nameRe.test(text) || m.codeRe.test(text)).map(
    (m) => m.code,
  );
  if (markets.length === 1 && markets[0] !== undefined) {
    filters.push({ field: "market", op: "eq", value: markets[0] });
    matched.push(`market:${markets[0]}`);
  } else if (markets.length > 1) {
    filters.push({ field: "market", op: "in", values: markets });
    matched.push(`market:${markets.join(",")}`);
  }

  // Devices
  const mentionsMobile = /\b(mobile|phone|ios|android)\b/i.test(text);
  const mentionsDesktop = /\b(desktop|laptop)\b/i.test(text);
  const comparesDevices = mentionsMobile && mentionsDesktop;

  if (comparesDevices) {
    groupBy.push("device");
    matched.push("groupBy:device");
  } else if (mentionsMobile) {
    const val: DeviceType = "mobile";
    filters.push({ field: "device", op: "eq", value: val });
    matched.push("device:mobile");
  } else if (mentionsDesktop) {
    const val: DeviceType = "desktop";
    filters.push({ field: "device", op: "eq", value: val });
    matched.push("device:desktop");
  }

  // Product lines
  const products = PRODUCT_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.line);
  if (products.length === 1 && products[0] !== undefined) {
    filters.push({ field: "product_line", op: "eq", value: products[0] });
    matched.push(`product_line:${products[0]}`);
  } else if (products.length > 1) {
    filters.push({ field: "product_line", op: "in", values: products });
    matched.push(`product_line:${products.join(",")}`);
  }

  // Explicit groupBy clauses (including "which market..." / "which device..." / "which product...")
  if (
    /\b(by market|per market|across markets|by country|all markets|which market|which country|worst market|best market)\b/i.test(
      text,
    )
  ) {
    if (!groupBy.includes("market")) {
      groupBy.push("market");
      matched.push("groupBy:market");
    }
  }
  if (/\b(by device|per device|device breakdown|which device)\b/i.test(text)) {
    if (!groupBy.includes("device")) {
      groupBy.push("device");
      matched.push("groupBy:device");
    }
  }
  if (/\b(by product|per product|product line|by category|which product)\b/i.test(text)) {
    if (!groupBy.includes("product_line")) {
      groupBy.push("product_line");
      matched.push("groupBy:product_line");
    }
  }
  if (/\b(by day|daily|over time|day by day)\b/i.test(text)) {
    if (!groupBy.includes("event_date")) {
      groupBy.push("event_date");
      matched.push("groupBy:event_date");
    }
  }

  if (explicitMetric === null && filters.length === 0 && groupBy.length === 0) {
    return {
      ok: false,
      input: text,
      reason:
        "Could not recognize a metric, market, device, product line, or breakdown. Try asking about checkout conversion, revenue, orders, or an EU market (e.g. Germany, DE, Spain).",
    };
  }

  const metric = explicitMetric ?? "checkout_conversion";
  if (explicitMetric === null) {
    matched.push("metric:checkout_conversion(default)");
  }

  // Period comparison intent
  const requestedComparison =
    /\b(drop|dropped|fell|fall|decline|worse|worst|better|best|increase|rose|change|compare|vs|versus|why|previous|prior|trend|period)\b/i.test(
      text,
    );

  const hasDailyGroup = groupBy.includes("event_date");
  const warning =
    requestedComparison && hasDailyGroup
      ? "Period comparison isn't available with a daily breakdown."
      : undefined;

  const wantsComparison = requestedComparison && !hasDailyGroup;

  // Ordering for ranking questions ("dropped the most", "grew the most")
  const orderBy =
    wantsComparison &&
    groupBy.length > 0 &&
    /\b(dropped the most|fell the most|biggest drop|worst|most decline)\b/i.test(text)
      ? ("delta_rel_asc" as const)
      : wantsComparison &&
          groupBy.length > 0 &&
          /\b(grew the most|rose the most|biggest gain|best)\b/i.test(text)
        ? ("delta_rel_desc" as const)
        : undefined;

  const window = DATASET_WINDOWS.current;
  const comparisonWindow = wantsComparison ? DATASET_WINDOWS.baseline : undefined;
  if (comparisonWindow) {
    matched.push("compare:previous_30d");
  }
  if (orderBy) {
    matched.push(`orderBy:${orderBy}`);
  }

  const ast = QueryASTSchema.parse(
    buildTypedAst(metric, {
      window,
      ...(comparisonWindow ? { comparisonWindow } : {}),
      ...(orderBy ? { orderBy } : {}),
      filters,
      groupBy,
    }),
  );

  const scopeParts: string[] = [];
  for (const f of ast.filters) {
    const val = f.op === "in" ? f.values.join(", ") : f.value;
    scopeParts.push(`${f.field}=${val}`);
  }
  const groupText = ast.groupBy.length > 0 ? ` grouped by ${ast.groupBy.join(", ")}` : "";
  const compareText = ast.comparisonWindow ? " vs previous 30d" : " (current 30d)";
  const scopeText =
    scopeParts.length > 0 ? ` for ${scopeParts.join(" & ")}` : " across all EU markets";

  return {
    ok: true,
    ast,
    matchedTokens: matched,
    summary: `${ast.metric.replaceAll("_", " ")}${scopeText}${groupText}${compareText}`,
    ...(warning ? { warning } : {}),
  };
}
