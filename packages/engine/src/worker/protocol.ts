import type { QueryASTInput } from "../ast/schema.js";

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

export type WorkerRequest =
  | { readonly id: string; readonly type: "init"; readonly seed?: number }
  | { readonly id: string; readonly type: "query_ast"; readonly ast: QueryASTInput }
  | { readonly id: string; readonly type: "query_sql"; readonly sql: string }
  | { readonly id: string; readonly type: "dispose" };

export type WorkerResponse =
  | {
      readonly id: string;
      readonly ok: true;
      readonly type: "init";
      readonly payload: InitResponsePayload;
    }
  | {
      readonly id: string;
      readonly ok: true;
      readonly type: "query";
      readonly payload: QueryExecutionResult;
    }
  | { readonly id: string; readonly ok: true; readonly type: "dispose" }
  | { readonly id: string; readonly ok: false; readonly error: string };
