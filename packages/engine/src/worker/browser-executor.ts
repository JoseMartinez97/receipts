import * as duckdb from "@duckdb/duckdb-wasm";
import { compileAstToSql } from "../ast/compiler.js";
import type { QueryASTInput } from "../ast/schema.js";
import { DEFAULT_SOCARRAT_SEED, generateSocarratDataset } from "../dataset/socarrat.js";
import type { AstExecutor } from "../verifier/verify.js";
import type { InitResponsePayload, QueryExecutionResult, SqlRow } from "./protocol.js";

function normalizeCellValue(val: unknown): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "bigint") return Number(val);
  if (typeof val === "number" || typeof val === "string" || typeof val === "boolean") {
    return val;
  }
  return String(val);
}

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
  const csvLines = new Array<string>(rows.length + 1);
  csvLines[0] =
    "session_id,event_date,market,device,product_line,reached_cart,reached_shipping,reached_payment,completed_order,order_value_eur";
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    csvLines[i + 1] =
      `${r.session_id},${r.event_date},${r.market},${r.device},${r.product_line},${r.reached_cart},${r.reached_shipping},${r.reached_payment},${r.completed_order},${r.order_value_eur}`;
  }
  await db.registerFileText("socarrat.csv", csvLines.join("\n"));

  const conn = await db.connect();
  await conn.query(`
    CREATE OR REPLACE TABLE checkout_sessions AS
    SELECT * FROM read_csv('socarrat.csv', header=true, columns={
      'session_id': 'VARCHAR',
      'event_date': 'VARCHAR',
      'market': 'VARCHAR',
      'device': 'VARCHAR',
      'product_line': 'VARCHAR',
      'reached_cart': 'INTEGER',
      'reached_shipping': 'INTEGER',
      'reached_payment': 'INTEGER',
      'completed_order': 'INTEGER',
      'order_value_eur': 'DOUBLE'
    })
  `);

  const initInfo: InitResponsePayload = {
    totalRows: rows.length,
    loadDurationMs: Math.round((performance.now() - start) * 100) / 100,
    seed,
  };

  async function querySql(sql: string): Promise<QueryExecutionResult> {
    const qStart = performance.now();
    const table = await conn.query(sql);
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
