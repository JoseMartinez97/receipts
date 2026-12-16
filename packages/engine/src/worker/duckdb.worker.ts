/// <reference lib="webworker" />

import * as duckdb from "@duckdb/duckdb-wasm";
import { compileAstToSql } from "../ast/compiler.js";
import { DEFAULT_SOCARRAT_SEED, generateSocarratDataset } from "../dataset/socarrat.js";
import type { SqlRow, WorkerRequest, WorkerResponse } from "./protocol.js";

let db: duckdb.AsyncDuckDB | null = null;
let conn: duckdb.AsyncDuckDBConnection | null = null;

function normalizeCellValue(val: unknown): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "bigint") return Number(val);
  if (typeof val === "number" || typeof val === "string" || typeof val === "boolean") {
    return val;
  }
  return String(val);
}

async function initEngine(
  seed: number,
): Promise<{ totalRows: number; loadDurationMs: number; seed: number }> {
  const start = performance.now();

  if (conn) {
    await conn.close();
    conn = null;
  }
  if (db) {
    await db.terminate();
    db = null;
  }

  const bundles = duckdb.getJsDelivrBundles();
  const bundle = await duckdb.selectBundle(bundles);
  if (!bundle.mainWorker) {
    throw new Error("DuckDB-WASM mainWorker URL is unavailable in this environment");
  }

  const workerUrl = URL.createObjectURL(
    new Blob([`importScripts("${bundle.mainWorker}");`], { type: "text/javascript" }),
  );
  const innerWorker = new Worker(workerUrl);
  const logger = new duckdb.VoidLogger();

  db = new duckdb.AsyncDuckDB(logger, innerWorker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(workerUrl);

  const rows = generateSocarratDataset({ seed });
  await db.registerFileText("socarrat.json", JSON.stringify(rows));

  conn = await db.connect();
  await conn.query(
    "CREATE OR REPLACE TABLE checkout_sessions AS SELECT * FROM read_json_auto('socarrat.json')",
  );

  return {
    totalRows: rows.length,
    loadDurationMs: Math.round((performance.now() - start) * 100) / 100,
    seed,
  };
}

async function runSql(sql: string) {
  if (!conn) {
    throw new Error("DuckDB engine is not initialized. Send an 'init' message first.");
  }
  const start = performance.now();
  const table = await conn.query(sql);
  const durationMs = Math.round((performance.now() - start) * 100) / 100;

  const rows: SqlRow[] = table.toArray().map((row) => {
    const raw = row.toJSON() as Record<string, unknown>;
    const normalized: SqlRow = {};
    for (const [k, v] of Object.entries(raw)) {
      normalized[k] = normalizeCellValue(v);
    }
    return normalized;
  });

  return {
    rows,
    sql,
    durationMs,
    rowCount: rows.length,
  };
}

const workerScope = self as DedicatedWorkerGlobalScope;

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case "init": {
        const payload = await initEngine(req.seed ?? DEFAULT_SOCARRAT_SEED);
        const res: WorkerResponse = { id: req.id, ok: true, type: "init", payload };
        workerScope.postMessage(res);
        break;
      }
      case "query_ast": {
        const compiled = compileAstToSql(req.ast);
        const payload = await runSql(compiled.sql);
        const res: WorkerResponse = { id: req.id, ok: true, type: "query", payload };
        workerScope.postMessage(res);
        break;
      }
      case "query_sql": {
        const payload = await runSql(req.sql);
        const res: WorkerResponse = { id: req.id, ok: true, type: "query", payload };
        workerScope.postMessage(res);
        break;
      }
      case "dispose": {
        if (conn) await conn.close();
        if (db) await db.terminate();
        conn = null;
        db = null;
        const res: WorkerResponse = { id: req.id, ok: true, type: "dispose" };
        workerScope.postMessage(res);
        break;
      }
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const res: WorkerResponse = { id: req.id, ok: false, error: message };
    workerScope.postMessage(res);
  }
};
