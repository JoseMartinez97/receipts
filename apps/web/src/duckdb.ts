import type * as duckdb from "@duckdb/duckdb-wasm";
import ehWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import duckdbWasmEh from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import { type BrowserDuckDbSession, createBrowserDuckDbSession } from "@receipts/engine";

/**
 * Ships only the WebAssembly Exception Handling (EH) bundle — supported by
 * current Chromium, Firefox, and WebKit — avoiding the 39.4 MB legacy MVP bundle.
 */
const LOCAL_BUNDLES: duckdb.DuckDBBundles = {
  mvp: {
    mainModule: duckdbWasmEh,
    mainWorker: ehWorker,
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
