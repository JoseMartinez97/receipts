export type SqlRow = Record<string, string | number | boolean | null>;

export interface QueryExecutionResult {
  readonly rows: SqlRow[];
  readonly sql: string;
  readonly durationMs: number;
  readonly rowCount: number;
}

export interface InitResponsePayload {
  readonly totalRows: number;
  readonly loadDurationMs: number;
  readonly seed: number;
}
