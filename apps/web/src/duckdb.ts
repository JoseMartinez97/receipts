import type * as duckdb from "@duckdb/duckdb-wasm";
import ehWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import duckdbWasmEh from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import {
  type BrowserDuckDbSession,
  createBrowserDuckDbSession,
  type F1TableName,
} from "@receipts/engine";
import driversUrl from "../../../data/f1/drivers.csv.gz?url";
import lapsUrl from "../../../data/f1/laps.csv.gz?url";
import pitStopsUrl from "../../../data/f1/pit_stops.csv.gz?url";
import racesUrl from "../../../data/f1/races.csv.gz?url";
import resultsUrl from "../../../data/f1/results.csv.gz?url";
import stintsUrl from "../../../data/f1/stints.csv.gz?url";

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

const LOCAL_F1_DATA_FILES: Record<F1TableName, string> = {
  races: racesUrl,
  drivers: driversUrl,
  results: resultsUrl,
  stints: stintsUrl,
  pit_stops: pitStopsUrl,
  laps: lapsUrl,
};

let sessionPromise: Promise<BrowserDuckDbSession> | null = null;

/**
 * Returns a singleton local-first DuckDB-WASM browser session loaded from
 * same-origin Vite assets (zero external network calls).
 */
export function getBrowserDuckDbSession(): Promise<BrowserDuckDbSession> {
  if (!sessionPromise) {
    sessionPromise = createBrowserDuckDbSession({
      bundles: LOCAL_BUNDLES,
      dataFiles: LOCAL_F1_DATA_FILES,
    });
  }
  return sessionPromise;
}
