import * as duckdb from "@duckdb/duckdb-wasm";
import { compileAstToSql } from "../ast/compiler.js";
import type { QueryASTInput } from "../ast/schema.js";
import { F1_SNAPSHOT_STATS } from "../dataset/f1.js";
import type { AstExecutor } from "../verifier/verify.js";
import type { InitResponsePayload, QueryExecutionResult } from "./protocol.js";
import {
  buildCreateF1TableSql,
  F1_TABLE_NAMES,
  type F1TableName,
  registeredFileName,
  runQuerySqlAsync,
} from "./shared.js";

export interface BrowserDuckDbOptions {
  readonly bundles: duckdb.DuckDBBundles;
  readonly dataFiles: Record<F1TableName, string>;
}

export interface BrowserDuckDbSession extends AstExecutor {
  readonly initInfo: InitResponsePayload;
  queryAst(ast: QueryASTInput): Promise<QueryExecutionResult>;
  querySql(sql: string): Promise<QueryExecutionResult>;
  close(): Promise<void>;
}

/**
 * Direct AsyncDuckDB browser session using locally-bundled WASM + worker assets
 * and same-origin F1 `.csv.gz` assets (zero external network calls).
 */
export async function createBrowserDuckDbSession(
  options: BrowserDuckDbOptions,
): Promise<BrowserDuckDbSession> {
  const start = performance.now();

  const bundle = await duckdb.selectBundle(options.bundles);
  if (!bundle.mainWorker) {
    throw new Error("DuckDB-WASM bundle is missing a mainWorker URL.");
  }

  const worker = new Worker(bundle.mainWorker);
  const logger = new duckdb.VoidLogger();
  const db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

  const fetchedBuffers = await Promise.all(
    F1_TABLE_NAMES.map(async (table) => {
      const url = options.dataFiles[table];
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to fetch local F1 dataset table "${table}" (${res.status}).`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { table, bytes };
    }),
  );

  const conn = await db.connect();
  await conn.query("SET autoinstall_known_extensions=false; SET autoload_known_extensions=false;");

  for (const { table, bytes } of fetchedBuffers) {
    const filename = registeredFileName(table, bytes);
    await db.registerFileBuffer(filename, bytes);
    await conn.query(buildCreateF1TableSql(table, filename));
  }

  const initInfo: InitResponsePayload = {
    totalRows: F1_SNAPSHOT_STATS.cleanLaps,
    cleanLaps: F1_SNAPSHOT_STATS.cleanLaps,
    resultsRows: F1_SNAPSHOT_STATS.resultsRows,
    pitStopRows: F1_SNAPSHOT_STATS.pitStopRows,
    gpRaces: F1_SNAPSHOT_STATS.gpRaces,
    loadDurationMs: Math.round((performance.now() - start) * 100) / 100,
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
