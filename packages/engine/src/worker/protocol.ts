export type SqlRow = Record<string, string | number | boolean | null>;

export interface QueryExecutionResult {
  readonly rows: SqlRow[];
  readonly sql: string;
  readonly durationMs: number;
  readonly rowCount: number;
}

export interface InitResponsePayload {
  readonly totalRows: number;
  readonly cleanLaps: number;
  readonly resultsRows: number;
  readonly pitStopRows: number;
  readonly gpRaces: number;
  readonly loadDurationMs: number;
}
