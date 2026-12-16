# receipts

**Verifiable AI analytics. Every claim prints a receipt.**

LLMs are great at explaining data and terrible at being trusted with numbers. `receipts` takes a strict position: the model never gets the last word on a number. Every analytical claim is a **structured object** — a typed query AST, the value it should produce, and the sentence that will be shown — and a deterministic verifier checks it before it is printed as `VERIFIED` or `REJECTED`.

The demo data is **Socarrat & Co.**, a fictional shop selling Valencian paella pans in 10 EU markets: a seeded, reproducible checkout funnel of 25,525 sessions.

> **Status:** Milestones 1, 2, and 3 (engine, verifier, local-first Vite workbench, thermal receipts, Tear & Pin, Liar Mode, and CI evals) are done. Everything runs deterministically in the browser with zero external network calls or API keys. Live deployment, walkthrough video, and write-up remain in Milestone 4.

![Rejected thermal receipt](./docs/media/rejected-receipt.png)

---

## What the verifier does

```ts
await verifyClaim(
  {
    id: "de-drop",
    title: "DE checkout conversion",
    ast: {
      metric: "checkout_conversion",
      method: "ratio_of_sums",
      window: current,
      comparisonWindow: baseline,
      filters: [{ field: "market", op: "eq", value: "DE" }],
    },
    claimedValue: -0.42,
    unit: "relative_delta",
    prose: "DE checkout conversion fell 42% vs the previous 30 days.",
  },
  engine,
);
```

```text
REJECTED
  L1 VALUE_MISMATCH           Claimed -42.0%, but the query returns -26.0%.
  L2 SIMPSON_PARADOX (warning) By device: the aggregate dropped, but every segment
                               (desktop, mobile) rose: the change comes from a shift in mix.
  L3 UNGROUNDED_PROSE_NUMBER   "42" in the text does not match any verified number.
```

| Layer                   | Checks                                                                                                                                                                           | Why it is needed                                                                                    |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **1 · Execution**       | Re-runs the claim's AST on DuckDB and compares the number (per-unit tolerance).                                                                                                  | Catches invented or mis-copied values.                                                              |
| **2 · Methodology**     | Lints the AST: average of daily ratios, unequal or overlapping windows, segments that do not exist. Looks for Simpson's paradox on every dimension the claim does not filter on. | Layer 1 is not enough: a query that uses `avg_of_ratios` reproduces its own wrong number perfectly. |
| **3 · Prose grounding** | Every number and date in the sentence must be the verified value (at the precision written), a window length, or a window boundary.                                              | A correct number can still be wrapped in an invented one.                                           |

Any error rejects the claim. Simpson's paradox is a **warning**: the drop in Germany is real, but blaming worse checkout performance would be wrong — both desktop and mobile improved; mobile traffic share went from 26% to 75%. See [ADR 0001](./docs/decisions/0001-three-layer-verifier.md).

---

## Liar Mode

Toggle **Liar Mode** in the top bar to stress-test the verifier against four deterministic analytical traps (no LLM or API keys required). Each trap passes Layer-1 arithmetic so only the right methodological or prose layer catches it — and **all four end in `REJECTED`**:

1. **Average of daily ratios (`AVG_OF_RATIOS`)** → `REJECTED` (L2). Averages daily conversion rates (`29.1%`) instead of dividing total orders by total sessions (`Correct: 28.6%`).
2. **Simpson's paradox + false causal claim (`SIMPSON_PARADOX` + `CONTRADICTED_CAUSAL_PROSE`)** → `REJECTED` (L2 warning + L3 error). The `-26.0%` aggregate drop is real, but the analyst's causal claim ("desktop and mobile both got worse") contradicts the actual positive deltas of both segments.
3. **Incomparable windows (`INCOMPARABLE_WINDOWS`)** → `REJECTED` (L2). Compares a 30-day window against a 14-day window (`Correct:` recomputed on a matched 30d-vs-30d comparison).
4. **Invented number in prose (`UNGROUNDED_PROSE_NUMBER`)** → `REJECTED` (L3). States the real `28.6%` rate (kept unstruck) while sneaking an ungrounded `"64% abandoned at payment"` (struck through inline in the prose).

![Liar Mode workbench](./docs/media/liar-mode.png)

![Simpson's paradox rejected receipt](./docs/media/simpson-rejected.png)

---

## Architecture

```mermaid
flowchart LR
  LLM["LLM (Milestone 3)"] -- "StructuredClaim (Zod)" --> V["verifyClaim()"]
  V --> L2["L2 · methodology lint"]
  V --> C["AST → SQL compiler"]
  C --> D["DuckDB-WASM<br/>(Web Worker / Node)"]
  D --> DS["Socarrat & Co.<br/>25,525 seeded rows"]
  D --> L1["L1 · value check"]
  L1 --> L3["L3 · prose grounding"]
  L2 --> R["VERIFIED / REJECTED + evidence SQL"]
  L3 --> R
```

- **[`apps/web`](./apps/web)** — Vite + React 19 + strict TypeScript workbench.
  - Serves DuckDB-WASM locally via Vite `?url` assets (no CDN, no remote extension downloads; see [ADR 0002](./docs/decisions/0002-direct-async-duckdb-local-wasm.md)).
  - Deterministic NL → AST prompt bar, editable query sentence, SQL/AST/Source Rows inspector, shareable URL state, and `Editorial` / `Compact` surface toggle.
  - Browser path verified end-to-end with Playwright (`pnpm test:e2e`).
- **[`packages/engine`](./packages/engine)** — no UI dependencies.
  - `dataset/` — Mulberry32-seeded generator. Germany contains a real Simpson's paradox; its realised values are pinned in tests.
  - `ast/` — `QueryAST` is a discriminated union on `metric`, so each metric only accepts methods that make sense (`sessions` + `ratio_of_sums` cannot be expressed). The compiler emits SQL from whitelisted identifiers and escaped literals only; `url.ts` serializes and validates shareable query links.
  - `nl/` — deterministic English NL → AST parser.
  - `verifier/` — `verifyClaim()` and the three layers above.
  - `worker/` — `createBrowserDuckDbSession()` (direct `AsyncDuckDB`) plus a Node runner used by tests and benchmarks.
- **[`packages/tokens`](./packages/tokens)** — design tokens for the two surfaces (`receipt` and dense `compact` table), with `prefers-reduced-motion` handled in the generated CSS.

TypeScript runs with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature`. CI runs Biome, typecheck, tests and build on every PR.

---

## Benchmarks

`pnpm bench` — DuckDB-WASM **in Node** (not yet measured in the browser), Apple M1 Pro, 25,525 rows, 15 runs after warm-up:

| Query                                   | Median |    p95 |
| :-------------------------------------- | -----: | -----: |
| DE conversion, period over period       | 2.7 ms | 3.2 ms |
| DE conversion by device (Simpson check) | 3.6 ms | 4.9 ms |
| Conversion by market, all 10 markets    | 3.2 ms | 4.0 ms |
| DE `avg_of_ratios` (daily subquery)     | 1.1 ms | 2.1 ms |

Cold start (generate data + load into DuckDB): ~700 ms.

---

## Development

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test && pnpm eval && pnpm build
pnpm test:e2e
pnpm bench
```

`pnpm eval` runs the 12-case verifier evaluation suite in [`packages/engine/evals/claims.json`](./packages/engine/evals/claims.json) (4 honest claims, the 4 Liar Mode traps, and 4 cross-market/metric variants including `PHANTOM_SEGMENT`, `VALUE_MISMATCH`, and `OVERLAPPING_WINDOWS`) against DuckDB-WASM in Node and exits non-zero on any mismatch. It also runs on every PR in CI.

## Hosting & WASM bundle size

`apps/web` bundles DuckDB-WASM locally (`duckdb-eh.wasm` is **34.2 MB** / ~7.6 MB gzip; `duckdb-mvp.wasm` is **39.4 MB** / ~8.7 MB gzip) so the browser makes zero third-party CDN calls.

- **Cloudflare Pages:** enforces a hard **25 MiB per-file limit** (cannot be raised on any plan). Neither `.wasm` file fits as a static Pages asset.
- **Vercel:** standard Git/Vite builds do not have a 25 MiB per-file cap (Hobby allows up to 100 MB static uploads; Pro 1 GB). Both `.wasm` files can be served directly from the app's origin.

**Decision:** deploy the live demo on **Vercel** (standard Git build) so DuckDB-WASM stays same-origin with zero external dependencies.

**Future options (not implemented yet):**

- Drop `duckdb-mvp.wasm` and serve only `duckdb-eh.wasm` (halving build output from ~74 MB to ~35 MB; Wasm Exception Handling is supported in current Chrome, Firefox, and Safari).
- If moving to Cloudflare Pages, serve the `.wasm` files from a **Cloudflare R2** bucket under a custom subdomain (zero egress fees) to stay under the 25 MiB Pages asset limit.

## Roadmap

- [x] **1 · Engine** — monorepo, tokens, seeded dataset, typed AST and SQL compiler, DuckDB-WASM runner, three-layer verifier, tests, CI.
- [x] **2 · Product** — Vite app; editable query sentence; inspector (SQL, AST, rows); shareable URLs; compact mode; deterministic NL → AST; direct `AsyncDuckDB` with locally bundled WASM and Playwright browser E2E.
- [x] **3 · Receipts & Liar Mode** — scalar claim builder (`buildClaimFromResult`), thermal `<Receipt>` with deterministic SHA-256 ID and stamps, Tear & Pin (`P` + `localStorage`), deterministic Liar Mode with 4 real analytical traps, 12-case `pnpm eval` suite in CI.
- [ ] **4 · Launch** — accessibility polish, live Vercel deploy, write-up and a 90-second walkthrough.
