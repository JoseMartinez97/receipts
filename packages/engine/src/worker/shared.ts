import type { QueryExecutionResult, SqlRow } from "./protocol.js";

export const F1_TABLE_NAMES = [
  "races",
  "drivers",
  "results",
  "stints",
  "pit_stops",
  "laps",
] as const;

export type F1TableName = (typeof F1_TABLE_NAMES)[number];

export const F1_TABLE_SCHEMAS: Record<F1TableName, ReadonlyArray<readonly [string, string]>> = {
  races: [
    ["session_key", "INTEGER"],
    ["meeting_key", "INTEGER"],
    ["season", "INTEGER"],
    ["round_number", "INTEGER"],
    ["session_name", "VARCHAR"],
    ["meeting_name", "VARCHAR"],
    ["country_name", "VARCHAR"],
    ["circuit_short_name", "VARCHAR"],
    ["location", "VARCHAR"],
    ["date_start", "DATE"],
    ["is_wet_race", "BOOLEAN"],
    ["has_safety_car", "BOOLEAN"],
    ["avg_air_temp_c", "DOUBLE"],
    ["avg_track_temp_c", "DOUBLE"],
  ],
  drivers: [
    ["session_key", "INTEGER"],
    ["season", "INTEGER"],
    ["driver_number", "INTEGER"],
    ["driver_code", "VARCHAR"],
    ["full_name", "VARCHAR"],
    ["first_name", "VARCHAR"],
    ["last_name", "VARCHAR"],
    ["team_name", "VARCHAR"],
    ["country_code", "VARCHAR"],
  ],
  results: [
    ["session_key", "INTEGER"],
    ["season", "INTEGER"],
    ["round_number", "INTEGER"],
    ["session_name", "VARCHAR"],
    ["driver_number", "INTEGER"],
    ["driver_code", "VARCHAR"],
    ["team_name", "VARCHAR"],
    ["position", "INTEGER"],
    ["number_of_laps", "INTEGER"],
    ["points", "DOUBLE"],
    ["dnf", "BOOLEAN"],
    ["dns", "BOOLEAN"],
    ["dsq", "BOOLEAN"],
    ["duration_s", "DOUBLE"],
    ["gap_to_leader_s", "DOUBLE"],
  ],
  stints: [
    ["session_key", "INTEGER"],
    ["season", "INTEGER"],
    ["driver_number", "INTEGER"],
    ["driver_code", "VARCHAR"],
    ["team_name", "VARCHAR"],
    ["stint_number", "INTEGER"],
    ["compound", "VARCHAR"],
    ["lap_start", "INTEGER"],
    ["lap_end", "INTEGER"],
    ["stint_laps", "INTEGER"],
    ["tyre_age_at_start", "INTEGER"],
  ],
  pit_stops: [
    ["session_key", "INTEGER"],
    ["season", "INTEGER"],
    ["round_number", "INTEGER"],
    ["country_name", "VARCHAR"],
    ["circuit_short_name", "VARCHAR"],
    ["session_name", "VARCHAR"],
    ["driver_number", "INTEGER"],
    ["driver_code", "VARCHAR"],
    ["team_name", "VARCHAR"],
    ["lap_number", "INTEGER"],
    ["lane_duration_s", "DOUBLE"],
    ["stop_duration_s", "DOUBLE"],
    ["pit_duration_s", "DOUBLE"],
  ],
  laps: [
    ["session_key", "INTEGER"],
    ["season", "INTEGER"],
    ["round_number", "INTEGER"],
    ["session_name", "VARCHAR"],
    ["country_name", "VARCHAR"],
    ["circuit_short_name", "VARCHAR"],
    ["driver_number", "INTEGER"],
    ["driver_code", "VARCHAR"],
    ["team_name", "VARCHAR"],
    ["lap_number", "INTEGER"],
    ["lap_duration_s", "DOUBLE"],
    ["sector_1_s", "DOUBLE"],
    ["sector_2_s", "DOUBLE"],
    ["sector_3_s", "DOUBLE"],
    ["stint_number", "INTEGER"],
    ["compound", "VARCHAR"],
    ["tyre_age_laps", "INTEGER"],
    ["weather", "VARCHAR"],
    ["rainfall", "INTEGER"],
    ["track_temp_c", "DOUBLE"],
    ["air_temp_c", "DOUBLE"],
  ],
};

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function registeredFileName(table: F1TableName, bytes: Uint8Array): string {
  return isGzipBytes(bytes) ? `${table}.csv.gz` : `${table}.csv`;
}

export function buildCreateF1TableSql(table: F1TableName, filename: string): string {
  const schema = F1_TABLE_SCHEMAS[table];
  const colDefs = schema.map(([col, type]) => `'${col}': '${type}'`).join(",\n    ");
  return `
    CREATE OR REPLACE TABLE ${table} AS
    SELECT * FROM read_csv('${filename}', header=true, columns={
      ${colDefs}
    })
  `;
}

export function normalizeCellValue(
  val: unknown,
  columnName?: string,
): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if ((columnName === "date_start" || columnName === "event_date") && typeof val === "number") {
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
