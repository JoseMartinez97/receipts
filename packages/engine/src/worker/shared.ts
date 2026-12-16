import type { CheckoutSessionRow } from "../dataset/schema.js";
import type { QueryExecutionResult, SqlRow } from "./protocol.js";

export const SOCARRAT_CSV_FILENAME = "socarrat.csv";

export const CHECKOUT_SESSIONS_SCHEMA: ReadonlyArray<readonly [string, string]> = [
  ["session_id", "VARCHAR"],
  ["event_date", "DATE"],
  ["market", "VARCHAR"],
  ["device", "VARCHAR"],
  ["product_line", "VARCHAR"],
  ["reached_cart", "INTEGER"],
  ["reached_shipping", "INTEGER"],
  ["reached_payment", "INTEGER"],
  ["completed_order", "INTEGER"],
  ["order_value_eur", "DOUBLE"],
];

export const CREATE_CHECKOUT_SESSIONS_SQL = `
  CREATE OR REPLACE TABLE checkout_sessions AS
  SELECT * FROM read_csv('${SOCARRAT_CSV_FILENAME}', header=true, columns={
    ${CHECKOUT_SESSIONS_SCHEMA.map(([col, type]) => `'${col}': '${type}'`).join(",\n    ")}
  })
`;

export function formatSocarratCsv(rows: readonly CheckoutSessionRow[]): string {
  const header = CHECKOUT_SESSIONS_SCHEMA.map(([col]) => col).join(",");
  const lines = new Array<string>(rows.length + 1);
  lines[0] = header;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    lines[i + 1] =
      `${r.session_id},${r.event_date},${r.market},${r.device},${r.product_line},${r.reached_cart},${r.reached_shipping},${r.reached_payment},${r.completed_order},${r.order_value_eur}`;
  }
  return lines.join("\n");
}

export function normalizeCellValue(
  val: unknown,
  columnName?: string,
): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (columnName === "event_date" && typeof val === "number") {
    return new Date(val).toISOString().slice(0, 10);
  }
  if (typeof val === "bigint") return Number(val);
  if (typeof val === "number" || typeof val === "string" || typeof val === "boolean") {
    return val;
  }
  return String(val);
}

export interface ArrowTableLike {
  toArray(): ReadonlyArray<{ toJSON(): unknown }>;
}

export function normalizeArrowRows(table: ArrowTableLike): SqlRow[] {
  return table.toArray().map((row) => {
    const raw = row.toJSON() as Record<string, unknown>;
    const normalized: SqlRow = {};
    for (const [k, v] of Object.entries(raw)) {
      normalized[k] = normalizeCellValue(v, k);
    }
    return normalized;
  });
}

export function runQuerySqlSync(
  conn: { query(sql: string): ArrowTableLike },
  sql: string,
): QueryExecutionResult {
  const qStart = performance.now();
  const table = conn.query(sql);
  const durationMs = Math.round((performance.now() - qStart) * 100) / 100;
  const rows = normalizeArrowRows(table);
  return { rows, sql, durationMs, rowCount: rows.length };
}

export async function runQuerySqlAsync(
  conn: { query(sql: string): Promise<ArrowTableLike> },
  sql: string,
): Promise<QueryExecutionResult> {
  const qStart = performance.now();
  const table = await conn.query(sql);
  const durationMs = Math.round((performance.now() - qStart) * 100) / 100;
  const rows = normalizeArrowRows(table);
  return { rows, sql, durationMs, rowCount: rows.length };
}
