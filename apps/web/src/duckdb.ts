import type * as duckdb from "@duckdb/duckdb-wasm";
import ehWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import mvpWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import duckdbWasmEh from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import duckdbWasmMvp from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";
import { type BrowserDuckDbSession, createBrowserDuckDbSession } from "@receipts/engine";

const LOCAL_BUNDLES: duckdb.DuckDBBundles = {
  mvp: {
    mainModule: duckdbWasmMvp,
    mainWorker: mvpWorker,
  },
  eh: {
    mainModule: duckdbWasmEh,
    mainWorker: ehWorker,
  },
};

let sessionPromise: Promise<BrowserDuckDbSession> | null = null;

/**
 * Returns a singleton local-first DuckDB-WASM browser session.
 * All WASM and worker assets are served from this origin via Vite `?url` imports.
 */
export function getBrowserDuckDbSession(): Promise<BrowserDuckDbSession> {
  if (!sessionPromise) {
    sessionPromise = createBrowserDuckDbSession({ bundles: LOCAL_BUNDLES });
  }
  return sessionPromise;
}
