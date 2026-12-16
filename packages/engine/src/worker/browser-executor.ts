import * as duckdb from "@duckdb/duckdb-wasm";
import { compileAstToSql } from "../ast/compiler.js";
import type { QueryASTInput } from "../ast/schema.js";
import { DEFAULT_SOCARRAT_SEED, generateSocarratDataset } from "../dataset/socarrat.js";
import type { AstExecutor } from "../verifier/verify.js";
import type { InitResponsePayload, QueryExecutionResult } from "./protocol.js";
import {
  CREATE_CHECKOUT_SESSIONS_SQL,
  formatSocarratCsv,
  runQuerySqlAsync,
  SOCARRAT_CSV_FILENAME,
} from "./shared.js";

export interface BrowserDuckDbOptions {
  readonly bundles: duckdb.DuckDBBundles;
  readonly seed?: number;
}

export interface BrowserDuckDbSession extends AstExecutor {
  readonly initInfo: InitResponsePayload;
  queryAst(ast: QueryASTInput): Promise<QueryExecutionResult>;
  querySql(sql: string): Promise<QueryExecutionResult>;
  close(): Promise<void>;
}

/**
 * Direct AsyncDuckDB browser session using locally-bundled WASM + worker assets
 * (no nested worker-in-worker, no external CDN dependency).
 * Uses the exact same CSV loader and typed schema as the Node executor.
 */
export async function createBrowserDuckDbSession(
  options: BrowserDuckDbOptions,
): Promise<BrowserDuckDbSession> {
  const start = performance.now();
  const seed = options.seed ?? DEFAULT_SOCARRAT_SEED;

  const bundle = await duckdb.selectBundle(options.bundles);
  if (!bundle.mainWorker) {
    throw new Error("DuckDB-WASM bundle is missing a mainWorker URL.");
  }

  const worker = new Worker(bundle.mainWorker);
  const logger = new duckdb.VoidLogger();
  const db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

  const rows = generateSocarratDataset({ seed });
  await db.registerFileText(SOCARRAT_CSV_FILENAME, formatSocarratCsv(rows));

  const conn = await db.connect();
  await conn.query(CREATE_CHECKOUT_SESSIONS_SQL);

  const initInfo: InitResponsePayload = {
    totalRows: rows.length,
    loadDurationMs: Math.round((performance.now() - start) * 100) / 100,
    seed,
  };

  function querySql(sql: string): Promise<QueryExecutionResult> {
    return runQuerySqlAsync(conn, sql);
  }

  return {
    initInfo,
    querySql,
    async queryAst(ast: QueryASTInput): Promise<QueryExecutionResult> {
      const compiled = compileAstToSql(ast);
      return querySql(compiled.sql);
    },
    async close(): Promise<void> {
      await conn.close();
      await db.terminate();
      worker.terminate();
    },
  };
}
