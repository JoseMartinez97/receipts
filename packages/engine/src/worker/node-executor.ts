import { createRequire } from "node:module";
import * as duckdb from "@duckdb/duckdb-wasm/blocking";
import { compileAstToSql } from "../ast/compiler.js";
import type { QueryASTInput } from "../ast/schema.js";
import { DEFAULT_SOCARRAT_SEED, generateSocarratDataset } from "../dataset/socarrat.js";
import type { InitResponsePayload, QueryExecutionResult, SqlRow } from "./protocol.js";

const require = createRequire(import.meta.url);

function normalizeCellValue(val: unknown): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "bigint") return Number(val);
  if (typeof val === "number" || typeof val === "string" || typeof val === "boolean") {
    return val;
  }
  return String(val);
}

export interface NodeDuckDbSession {
  readonly initInfo: InitResponsePayload;
  queryAst(ast: QueryASTInput): QueryExecutionResult;
  querySql(sql: string): QueryExecutionResult;
  close(): void;
}

/**
 * Real DuckDB-WASM execution engine for Node (Vitest, CI evals, and benchmarks).
 * Runs the exact same compiled DuckDB SQL against the seeded Socarrat & Co. dataset.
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
  db.registerFileText("socarrat.json", JSON.stringify(rows));

  const conn = db.connect();
  conn.query(
    "CREATE OR REPLACE TABLE checkout_sessions AS SELECT * FROM read_json_auto('socarrat.json')",
  );

  const initInfo: InitResponsePayload = {
    totalRows: rows.length,
    loadDurationMs: Math.round((performance.now() - start) * 100) / 100,
    seed,
  };

  function querySql(sql: string): QueryExecutionResult {
    const qStart = performance.now();
    const table = conn.query(sql);
    const durationMs = Math.round((performance.now() - qStart) * 100) / 100;

    const resultRows: SqlRow[] = table.toArray().map((row) => {
      const raw = row.toJSON() as Record<string, unknown>;
      const normalized: SqlRow = {};
      for (const [k, v] of Object.entries(raw)) {
        normalized[k] = normalizeCellValue(v);
      }
      return normalized;
    });

    return {
      rows: resultRows,
      sql,
      durationMs,
      rowCount: resultRows.length,
    };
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
