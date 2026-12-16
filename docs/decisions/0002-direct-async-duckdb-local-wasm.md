# ADR 0002 — Use AsyncDuckDB directly with locally bundled WASM assets

- **Status:** accepted
- **Date:** 2026-12-16

## Context

The Milestone 1 draft wrapped DuckDB-WASM inside a custom Web Worker (`duckdb.worker.ts`) that in turn spawned DuckDB's own worker via `importScripts` from jsDelivr (`getJsDelivrBundles()`). That setup had three concrete problems:

1. **Nested worker overhead:** `AsyncDuckDB` already runs DuckDB inside a dedicated Web Worker and handles message passing asynchronously. Adding a second wrapper worker duplicated serialization and lifecycle management for no benefit.
2. **External CDN dependency:** Fetching `.wasm` and `.worker.js` from jsDelivr breaks offline development, flakes in CI/E2E runs, and violates the goal of a zero-friction, self-contained demo.
3. **Untested browser path:** Because the worker used a CDN Blob shim, Vite and Playwright could not cleanly bundle or test the exact runtime path.

## Decision

Remove the wrapper worker (`duckdb.worker.ts` and `client.ts`) and expose `createBrowserDuckDbSession({ bundles, seed })` directly from `@receipts/engine`.

- The browser app (`apps/web`) imports the DuckDB-WASM `.wasm` and `.worker.js` files as local Vite static URLs (`?url`) and passes them as `DuckDBBundles` to `createBrowserDuckDbSession`.
- `createBrowserDuckDbSession` instantiates a single `Worker(bundle.mainWorker)` and `new AsyncDuckDB(logger, worker)`, seeds `checkout_sessions` via built-in `read_csv` (avoiding DuckDB's remote `json` extension autoload from `extensions.duckdb.org`), and implements `AstExecutor` directly.
- Zero requests are made to external CDNs or extension servers; all WASM assets are served from the app's own origin (asserted in the Playwright browser E2E test).

## Consequences

- Browser and Node sessions share the exact `AstExecutor` interface (`queryAst`, `querySql`, `initInfo`, `close`), so `verifyClaim(claim, session)` works identically in both environments.
- One fewer worker hop reduces IPC latency and simplifies error propagation and teardown.
- The production bundle includes DuckDB's `.wasm` assets (~30 MB on disk, streamed/compressed by the host), which is standard for local-first analytical apps and keeps the demo 100% self-contained.
