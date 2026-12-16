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

export interface NLParseResult {
  readonly ast: QueryAST;
  readonly matchedTokens: readonly string[];
  readonly summary: string;
}

const MARKET_PATTERNS: ReadonlyArray<{ readonly code: MarketCode; readonly re: RegExp }> = [
  { code: "DE", re: /\b(germany|german|de)\b/i },
  { code: "ES", re: /\b(spain|spanish|valencia|es)\b/i },
  { code: "FR", re: /\b(france|french|fr)\b/i },
  { code: "IT", re: /\b(italy|italian|it)\b/i },
  { code: "NL", re: /\b(netherlands|dutch|nl)\b/i },
  { code: "BE", re: /\b(belgium|belgian|be)\b/i },
  { code: "AT", re: /\b(austria|austrian|at)\b/i },
  { code: "PT", re: /\b(portugal|portuguese|pt)\b/i },
  { code: "SE", re: /\b(sweden|swedish|se)\b/i },
  { code: "PL", re: /\b(poland|polish|pl)\b/i },
];

const PRODUCT_PATTERNS: ReadonlyArray<{ readonly line: ProductLine; readonly re: RegExp }> = [
  { line: "polished_steel", re: /\b(polished[\s_-]?steel|steel)\b/i },
  { line: "enameled", re: /\b(enameled|enamel)\b/i },
  { line: "burner_kit", re: /\b(burner[\s_-]?kit|burner)\b/i },
  { line: "accessories", re: /\b(accessories|accessory)\b/i },
];

function detectMetric(text: string, matched: string[]): MetricName {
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
  matched.push("metric:checkout_conversion");
  return "checkout_conversion";
}

function buildTypedAst(
  metric: MetricName,
  base: {
    window: QueryAST["window"];
    comparisonWindow?: QueryAST["comparisonWindow"];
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
 * Covers Socarrat & Co. metrics, 10 EU markets, devices, product lines,
 * breakdowns, and period-over-period comparisons.
 */
export function parseNaturalLanguageToAst(rawInput: string): NLParseResult {
  const text = rawInput.trim();
  const matched: string[] = [];

  const metric = detectMetric(text, matched);
  const filters: FilterPredicate[] = [];
  const groupBy: GroupByDimension[] = [];

  // Markets
  const markets = MARKET_PATTERNS.filter((m) => m.re.test(text)).map((m) => m.code);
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

  // Explicit groupBy clauses
  if (/\b(by market|per market|across markets|by country|all markets)\b/i.test(text)) {
    if (!groupBy.includes("market")) {
      groupBy.push("market");
      matched.push("groupBy:market");
    }
  }
  if (/\b(by device|per device|device breakdown)\b/i.test(text)) {
    if (!groupBy.includes("device")) {
      groupBy.push("device");
      matched.push("groupBy:device");
    }
  }
  if (/\b(by product|per product|product line|by category)\b/i.test(text)) {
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

  // Period comparison intent
  const wantsComparison =
    /\b(drop|dropped|fell|fall|decline|increase|rose|change|compare|vs|versus|why|previous|prior|trend|period)\b/i.test(
      text,
    );

  const window = DATASET_WINDOWS.current;
  const comparisonWindow = wantsComparison ? DATASET_WINDOWS.baseline : undefined;
  if (comparisonWindow) {
    matched.push("compare:previous_30d");
  }

  const ast = QueryASTSchema.parse(
    buildTypedAst(metric, {
      window,
      ...(comparisonWindow ? { comparisonWindow } : {}),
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
    ast,
    matchedTokens: matched,
    summary: `${ast.metric.replaceAll("_", " ")}${scopeText}${groupText}${compareText}`,
  };
}
