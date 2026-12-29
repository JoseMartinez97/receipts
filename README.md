# receipts

[![CI](https://github.com/JoseMartinez97/receipts/actions/workflows/ci.yml/badge.svg)](https://github.com/JoseMartinez97/receipts/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

**Spot the F1 stat lie — every analytical claim audited live on 66,484 real Formula 1 laps in your browser.**

**Live demo:** https://receipts-orcin.vercel.app

![receipts F1 telemetry audit demo](./docs/media/demo.gif)

---

## What it does

AI analysts and sports pundits present bad statistics with the exact same confidence as real ones. They average race averages instead of weighting laps, compare unequal round counts or stint lengths, invent numbers, and attach false causal stories to Simpson's paradox.

`receipts` turns that problem into an interactive **5-round daily Formula 1 audit game** and **live telemetry explorer**, running **100% locally in the browser** via **DuckDB-WASM**:

1. **Play (5 Rounds — "Spot the F1 Stat Lie"):** Read a bold claim about a real 2023–2025 F1 race, decide whether it is **Verified** or hides one of **4 statistical traps**, and immediately see the **Telemetry Verdict Monitor** + live delta visualization prove it.
2. **Explore Data:** Ask questions in plain English, read by a rule-based parser (_"Compare Lawson vs Tsunoda pace at 2023 Dutch GP"_, _"Pit stop duration by team in 2025"_), tweak filters, inspect compound breakdowns, pin verdicts (`P`), and share exact URLs.
3. **Inspect SQL & Data (on demand):** Open the syntax-highlighted **DuckDB SQL**, validated **Zod `QueryAST`**, and live **Source Rows** in one click.

| Daily 5-Round Telemetry Audit                          | Simpson's Paradox Explorer & SQL Proof                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------- |
| ![Daily 5-round F1 audit](./docs/media/daily-game.png) | ![Simpson paradox explorer and SQL](./docs/media/simpson-explorer.png) |

---

## Where AI fits, and where it does not

There is **no language model in this repo today**. The claims in the game are built from templates over real data, and the question box is a deterministic parser. What is built is the part that has to be reliable: a verifier that takes a structured claim, the kind a model could be asked to return, and decides whether the data supports it. The reasoning is in [ADR 0001](./docs/decisions/0001-three-layer-verifier.md).

---

## Try it in 30 seconds

```bash
pnpm install
pnpm build
pnpm preview:prod
```

Open `http://127.0.0.1:4173` — zero API keys, zero backend, and zero external network calls (`connect-src 'self'`, `font-src 'self'`).

---

## How 3-layer verification works

Every scalar claim is a typed `StructuredClaim` (`QueryAST` + claimed number + unit + prose) audited deterministically before rendering a verdict:

| Layer                | Sector              | What it checks                                                                                                                                                     | Example failure                                                      |
| -------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| **L1 · Execution**   | `S1 · Data Check`   | Compiles `QueryAST` → DuckDB SQL, runs against local `.csv.gz` tables, and compares the result within unit tolerance                                               | `VALUE_MISMATCH`, `EMPTY_RESULT`                                     |
| **L2 · Methodology** | `S2 · Method Check` | Lints AST rules (weighted vs `avg_of_race_means`, equal round/stint windows, phantom drivers/teams) and checks `compound`/`weather` splits for Simpson's paradox   | `AVG_OF_RATIOS`, `INCOMPARABLE_WINDOWS`, `SIMPSON_PARADOX`           |
| **L3 · Grounding**   | `S3 · Claim Text`   | Checks numbers (digits or words), names, period and direction in the sentence against the SQL output. What the rules cannot read is `INCONCLUSIVE`, never verified | `WRONG_SUBJECT`, `CONTRADICTED_DIRECTION`, `UNGROUNDED_PROSE_NUMBER` |

When L1 or L2 rejects a claim, the engine automatically recomputes the true figure (`correctedValue`) so the monitor strikes through the distorted claim alongside the audited DuckDB truth (e.g. `~~23.890s~~ Actual: 23.270s`).

---

## Real 2023–2025 F1 dataset

The repo ships a cleaned, deterministic snapshot built from **[OpenF1](https://openf1.org/)** (`data/f1/*.csv.gz`, ~1.23 MB total gzipped):

- **66,484** clean green-flag racing laps across **70 Grands Prix** + **18 Sprints** (2023–2025)
- **1,756** race/sprint result rows, **2,339** pit-lane transits, and **3,977** tyre stints
- Pit in/out laps, lap 1, and safety-car/VSC laps are excluded and documented in [data/f1/README.md](./data/f1/README.md) and [docs/f1-mining-report.md](./docs/f1-mining-report.md).
- Zero official F1, FIA, or constructor logos, headshots, or trademarks are used anywhere in the app.

---

## Engineering notes

- **Architecture & ADRs:**
  - [ADR 0001 — Three-layer deterministic verifier](./docs/decisions/0001-three-layer-verifier.md)
  - [ADR 0002 — Direct AsyncDuckDB browser worker & local WASM bundling](./docs/decisions/0002-browser-duckdb-worker.md)
  - [ADR 0003 — OpenF1 data source selection & licensing](./docs/decisions/0003-f1-data-source.md)
- **Measured DuckDB-WASM performance** (`pnpm bench`, Apple Silicon Node DuckDB-WASM on all 66,484 clean laps):
  - Cold load (all 6 `.csv.gz` tables): **808.2 ms**
  - `2023 Dutch GP LAW vs TSU` weighted pace: **2.71 ms** median (`3.43 ms` p95)
  - `2023 Dutch GP LAW vs TSU` compound Simpson check: **3.50 ms** median (`5.62 ms` p95)
  - `2025` championship points by driver: **1.38 ms** median (`1.99 ms` p95)
  - `2025` `avg_of_race_means` CTE trap: **1.02 ms** median (`1.67 ms` p95)
- **Verifier evals in CI (`pnpm eval`):** **20/20** F1 cases (honest controls, all 4 trap families, phantom drivers, value mismatches, Simpson causal lies, reversed comparisons, wrong drivers, and sentences it must leave undecided).
- **Tests & accessibility:**
  - **38** unit/integration tests (`@receipts/tokens`, `@receipts/engine`, `@receipts/web`)
  - **24** cross-browser Playwright E2E tests across **Chromium, Firefox, and WebKit** (`pnpm test:e2e`), including `@axe-core/playwright` WCAG 2.1 AA audits (0 serious/critical violations), full keyboard navigation, `prefers-reduced-motion: reduce`, and `375×812` mobile tap-target checks.
- **Zero-network deployment:** Strict CSP (`default-src 'self'`, `connect-src 'self'`, `font-src 'self'`) with self-hosted `Titillium Web` + `JetBrains Mono` WOFF2 fonts and `duckdb-eh.wasm` bundled locally for Vercel ([docs/deploy.md](./docs/deploy.md)).

---

## Scripts

```bash
pnpm lint          # Biome lint + format check
pnpm typecheck     # Builds the shared packages, then strict TypeScript everywhere
pnpm test          # Builds the shared packages, then Vitest (tokens, engine, web)
pnpm eval          # 20-case F1 verifier evaluation suite
pnpm bench         # DuckDB-WASM F1 query latency benchmark
pnpm build         # Production build (apps/web/dist)
pnpm test:e2e      # Playwright E2E across Chromium, Firefox, WebKit
pnpm lhci          # Lighthouse CI accessibility & best-practices audit
```

---

## Licenses & attribution

- **Code:** [MIT License](./LICENSE) — José María Martínez.
- **Telemetry data (`data/f1/`):** Sourced from [OpenF1](https://openf1.org/) under **CC BY-NC-SA 4.0**. See [data/f1/README.md](./data/f1/README.md) for schema and attribution details.
