import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as duckdb from "@duckdb/duckdb-wasm/blocking";
import { compileAstToSql } from "../ast/compiler.js";
import type { QueryASTInput } from "../ast/schema.js";
import { F1_SNAPSHOT_STATS } from "../dataset/f1.js";
import type { AstExecutor } from "../verifier/verify.js";
import type { InitResponsePayload, QueryExecutionResult } from "./protocol.js";
import {
  buildCreateF1TableSql,
  F1_TABLE_NAMES,
  registeredFileName,
  runQuerySqlSync,
} from "./shared.js";

const require = createRequire(import.meta.url);

export interface NodeDuckDbOptions {
  readonly dataDir?: string;
}

export interface NodeDuckDbSession extends AstExecutor {
  readonly initInfo: InitResponsePayload;
  queryAst(ast: QueryASTInput): QueryExecutionResult;
  querySql(sql: string): QueryExecutionResult;
  close(): void;
}

export function defaultF1DataDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "..", "..", "..", "..", "data", "f1");
}

/**
 * Real DuckDB-WASM execution engine for Node (Vitest, CI evals, benchmarks).
 * Loads the exact 2023–2025 F1 `.csv.gz` snapshot tables via the same typed DDL
 * as the browser session, with extension auto-loading disabled for offline parity.
 */
export async function createNodeDuckDbSession(
  options: NodeDuckDbOptions = {},
): Promise<NodeDuckDbSession> {
  const start = performance.now();
  const dataDir = options.dataDir ?? defaultF1DataDir();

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

  const conn = db.connect();
  conn.query("SET autoinstall_known_extensions=false; SET autoload_known_extensions=false;");

  for (const table of F1_TABLE_NAMES) {
    const gzPath = path.join(dataDir, `${table}.csv.gz`);
    const bytes = new Uint8Array(readFileSync(gzPath));
    const filename = registeredFileName(table, bytes);
    db.registerFileBuffer(filename, bytes);
    conn.query(buildCreateF1TableSql(table, filename));
  }

  const initInfo: InitResponsePayload = {
    totalRows: F1_SNAPSHOT_STATS.cleanLaps,
    cleanLaps: F1_SNAPSHOT_STATS.cleanLaps,
    resultsRows: F1_SNAPSHOT_STATS.resultsRows,
    pitStopRows: F1_SNAPSHOT_STATS.pitStopRows,
    gpRaces: F1_SNAPSHOT_STATS.gpRaces,
    loadDurationMs: Math.round((performance.now() - start) * 100) / 100,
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
