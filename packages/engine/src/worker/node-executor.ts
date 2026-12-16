import { createRequire } from "node:module";
import * as duckdb from "@duckdb/duckdb-wasm/blocking";
import { compileAstToSql } from "../ast/compiler.js";
import type { QueryASTInput } from "../ast/schema.js";
import { DEFAULT_SOCARRAT_SEED, generateSocarratDataset } from "../dataset/socarrat.js";
import type { InitResponsePayload, QueryExecutionResult } from "./protocol.js";
import {
  CREATE_CHECKOUT_SESSIONS_SQL,
  formatSocarratCsv,
  runQuerySqlSync,
  SOCARRAT_CSV_FILENAME,
} from "./shared.js";

const require = createRequire(import.meta.url);

export interface NodeDuckDbSession {
  readonly initInfo: InitResponsePayload;
  queryAst(ast: QueryASTInput): QueryExecutionResult;
  querySql(sql: string): QueryExecutionResult;
  close(): void;
}

/**
 * Real DuckDB-WASM execution engine for Node (Vitest, CI evals, and benchmarks).
 * Uses the exact same CSV loader and typed schema as the browser executor.
 */
export async function createNodeDuckDbSession(
  seed: number = DEFAULT_SOCARRAT_SEED,
): Promise<NodeDuckDbSession> {
  const start = performance.now();

  const bundles: duckdb.DuckDBBundles = {
    mvp: {
      mainModule: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm"),
      mainWorker: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs"),
    },
    eh: {
      mainModule: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm"),
      mainWorker: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs"),
    },
  };

  const logger = new duckdb.VoidLogger();
  const db = await duckdb.createDuckDB(bundles, logger, duckdb.NODE_RUNTIME);
  await db.instantiate();

  const rows = generateSocarratDataset({ seed });
  db.registerFileText(SOCARRAT_CSV_FILENAME, formatSocarratCsv(rows));

  const conn = db.connect();
  conn.query(CREATE_CHECKOUT_SESSIONS_SQL);

  const initInfo: InitResponsePayload = {
    totalRows: rows.length,
    loadDurationMs: Math.round((performance.now() - start) * 100) / 100,
    seed,
  };

  function querySql(sql: string): QueryExecutionResult {
    return runQuerySqlSync(conn, sql);
  }

  return {
    initInfo,
    querySql,
    queryAst(ast: QueryASTInput): QueryExecutionResult {
      const compiled = compileAstToSql(ast);
      return querySql(compiled.sql);
    },
    close() {
      conn.close();
    },
  };
}
