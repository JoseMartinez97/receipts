# receipts

**Verifiable AI analytics. Every claim prints a receipt.**

`receipts` is an interactive analytics workbench built around a simple premise: never trust an LLM's numbers without deterministic proof. Every analytical claim is structured as a typed AST, compiled to DuckDB SQL, executed in a Web Worker against real data (**Socarrat & Co.**, a seeded 10-market EU eCommerce dataset), and audited by a **3-layer deterministic verifier** before being stamped `VERIFIED` or `REJECTED`.

> **Current status:** Milestone 1 (Core Engine, Tokens, DuckDB-WASM Worker, Tests & CI) complete. Interactive UI, Thermal Receipt Printer, and Liar Mode arrive in Milestones 2–3.

---

## Architecture (Milestone 1)

```mermaid
flowchart LR
  A["QueryAST (Zod)"] --> B["Layer-2 Methodological Linter"]
  A --> C["Pure SQL Compiler"]
  C --> D["DuckDB-WASM Web Worker"]
  D --> E["Socarrat & Co. Seeded Dataset (25,525 rows)"]
  D --> F["Verified Result + Timing + Row Evidence"]
```

### Packages

- [`packages/engine`](./packages/engine): Strict TypeScript analytics & verification engine with zero UI dependencies.
  - **Seeded dataset (`socarrat.ts`):** Deterministic Mulberry32 generator producing `25,525` checkout funnel sessions across 10 EU markets (`ES`, `DE`, `FR`, `IT`, `NL`, `BE`, `AT`, `PT`, `SE`, `PL`). Germany (`DE`) is mathematically seeded with a genuine **Simpson's Paradox** (overall checkout conversion drops >15% while both desktop and mobile conversion individually rise due to a mobile traffic mix shift).
  - **Typed AST & Pure SQL Compiler (`ast/`):** Zod-validated `QueryAST` supporting both valid aggregations (`ratio_of_sums`) and analytical anti-patterns (`avg_of_ratios`, unequal/overlapping windows, unknown segments) so the verifier can audit and prove faulty queries.
  - **DuckDB-WASM Worker (`worker/`):** Browser Web Worker + typed Promise RPC client (`duckdb.worker.ts`, `client.ts`) and Node DuckDB-WASM runner (`node-executor.ts`) executing the exact same compiled SQL in tests and benchmarks.
  - **Layer-2 Methodological Linter (`verifier/`):** Deterministic rules catching `AVG_OF_RATIOS`, `INCOMPARABLE_WINDOWS`, `OVERLAPPING_WINDOWS`, `PHANTOM_SEGMENT`, and `SIMPSON_PARADOX`.
- [`packages/tokens`](./packages/tokens): Design tokens for both **thermal receipt** (`receipt`) and **enterprise dense table** (`compact`) surfaces, including `prefers-reduced-motion` CSS generation.

---

## Measured Benchmarks

Reproducible via `pnpm bench` (`seed=20260301`, `25,525` rows, DuckDB-WASM in Node, 15 iterations after warmup):

| Query                                            |    Median |       p95 |
| :----------------------------------------------- | --------: | --------: |
| DE checkout conversion YoP (`ratio_of_sums`)     | `2.26 ms` | `3.12 ms` |
| DE checkout conversion by device (Simpson check) | `3.57 ms` | `4.19 ms` |
| All 10 EU markets breakdown                      | `2.78 ms` | `3.16 ms` |
| DE anti-pattern `avg_of_ratios` (daily CTE)      | `0.95 ms` | `1.43 ms` |

---

## Development

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm bench
```

## Roadmap

- [x] **Milestone 1 — Engine:** Strict TS monorepo, `@receipts/tokens`, seeded Socarrat & Co. dataset, Zod AST, SQL compiler, DuckDB-WASM worker, unit/integration tests, reproducible benchmarks, GitHub Actions CI.
- [ ] **Milestone 2 — Product:** Editable sentence query builder, SQL/AST Inspector drawer, shareable URL state, Compact Table mode, deterministic NL-to-AST (+ optional LLM adapter).
- [ ] **Milestone 3 — Verification & Craft:** 3-layer verifier (execution + AST methodology + prose grounding), thermal receipt UI with `VERIFIED`/`REJECTED` stamps, Tear & Pin (`P`), Liar Mode with 4 real analytical traps, CI evals.
- [ ] **Milestone 4 — Launch:** Playwright e2e + a11y checks, visual README with demo GIF, live deployment, write-up & 90s walkthrough video.
