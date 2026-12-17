# receipts

[![CI](https://github.com/kaizen-josemaria/receipts/actions/workflows/ci.yml/badge.svg)](https://github.com/kaizen-josemaria/receipts/actions/workflows/ci.yml)
[![License: MIT](./LICENSE)](./LICENSE)

**Every AI analytics claim prints a receipt — verified or rejected.**

<!-- TODO(José María): replace with live Vercel URL once deployed -->
**Live demo:** `[Live demo URL — deploy via docs/deploy.md]`

![receipts walkthrough demo](./docs/media/demo.gif)

---

## Why

LLMs explain data fluently and hallucinate numbers with the exact same confidence. They invent figures, average daily conversion rates instead of computing weighted ratios, compare 30-day windows against 14-day ones, and attach false causal explanations to Simpson's paradox.

`receipts` takes a strict stance: a model never gets the last word on a number. Every analytical claim is a typed object — a Zod-validated `QueryAST`, the claimed value, its unit, and the prose — audited locally against **DuckDB-WASM** before it is printed as `VERIFIED`, `VERIFIED WITH CAVEATS`, or `REJECTED`.

<!-- TODO(José María): add 2–3 sentences about your real multi-market eCommerce checkout / analytics experience that motivated this project -->

The demo runs on **Socarrat & Co.**, a fictional Valencian shop selling paella pans across 10 EU markets: a Mulberry32-seeded checkout funnel of **25,525 sessions** with a real Simpson's paradox in Germany (`DE`). Everything runs deterministically in the browser with zero API keys and zero external network calls.

---

## Try it in 30 seconds

```bash
pnpm install
pnpm build
pnpm preview:prod
```

Open `http://127.0.0.1:4173` and:

1. Inspect the default Germany (`DE`) receipt — `28.6%` (`−26.0%`), `VERIFIED WITH CAVEATS` (`SIMPSON_PARADOX`). Press **`P`** to tear and pin it.
2. Toggle **Liar Mode** in the top bar and step through all 4 analytical traps with **Reveal the trick** and **Next lie →**.
3. Open the **Inspector** (SQL, validated AST, and 25 live backing rows) or switch to **Compact** mode for a dense table view.

To run the full test suite locally (including all three Playwright browsers — Chromium, Firefox, and WebKit; CI runs Chromium only for speed):

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm eval && pnpm build
pnpm --filter @receipts/web exec playwright install chromium firefox webkit
pnpm test:e2e
```

---

## How verification works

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
  L1 VALUE_MISMATCH             Claimed -42.0%, but the query returns -26.0%.
  L2 SIMPSON_PARADOX (warning)  By device: the aggregate dropped, but every segment
                                (desktop, mobile) rose: the change comes from a shift in mix.
  L3 UNGROUNDED_PROSE_NUMBER    "42" in the text does not match any verified number.
```

| Layer                   | Checks                                                                                                                                                                                                                                   | Why it is needed                                                                         |
| :---------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| **1 · Execution**       | Re-runs the claim's AST on DuckDB and compares the number (per-unit tolerance).                                                                                                                                                          | Catches invented or mis-copied values.                                                   |
| **2 · Methodology**     | Lints the AST (`AVG_OF_RATIOS`, `INCOMPARABLE_WINDOWS`, `OVERLAPPING_WINDOWS`, `PHANTOM_SEGMENT`) and checks Simpson's paradox on every unfiltered dimension.                                                                            | Layer 1 alone passes `avg_of_ratios`, because the query reproduces its own wrong number. |
| **3 · Prose grounding** | Verifies every number and date in the prose against the verified value, comparison endpoints (`baseline_value`, `current_value`), and window boundaries; flags `CONTRADICTED_CAUSAL_PROSE` when named segments contradict actual deltas. | A real number can still be wrapped in an invented stat or a false causal claim.          |

When an L1/L2 error is fixable (`AVG_OF_RATIOS`, `INCOMPARABLE_WINDOWS`, `VALUE_MISMATCH`), `verifyClaim()` also computes `correctedValue` and `correctedSql` so a rejected receipt strikes through the bad claim and prints `Correct: <truth>` instead of echoing the mistake.

---

## Liar Mode

Toggle **Liar Mode** to test the verifier against four deterministic analytical traps (zero LLM calls). Every trap passes Layer-1 arithmetic so only the right methodological or prose layer catches it — and **all four end in `REJECTED`**:

1. **Average of daily ratios (`AVG_OF_RATIOS`)** → `REJECTED` (L2). Averages daily conversion rates (`~~29.1%~~`) instead of dividing total orders by total sessions (`Correct: 28.6%`).
2. **Simpson's paradox + false causal claim (`SIMPSON_PARADOX` + `CONTRADICTED_CAUSAL_PROSE`)** → `REJECTED` (L2 warning + L3 error). The `−26.0%` aggregate drop is real, but claiming "desktop and mobile both got worse" contradicts both segments' positive deltas.
3. **Incomparable windows (`INCOMPARABLE_WINDOWS`)** → `REJECTED` (L2). Compares a 30-day window against a 14-day window (`Correct:` recomputed on a matched 30d-vs-30d window).
4. **Invented number in prose (`UNGROUNDED_PROSE_NUMBER`)** → `REJECTED` (L3). Keeps the real `28.6%` headline unstruck while striking through the invented `64% [ungrounded]` inline in the prose.

|           Rejected receipt (`AVG_OF_RATIOS`)           |        Simpson's paradox (`CONTRADICTED_CAUSAL_PROSE`)         |
| :----------------------------------------------------: | :------------------------------------------------------------: |
| ![Rejected receipt](./docs/media/rejected-receipt.png) | ![Simpson rejected receipt](./docs/media/simpson-rejected.png) |

---

## Engineering notes

### Architecture & ADRs

- **[ADR 0001 — Three-layer claim verification](./docs/decisions/0001-three-layer-verifier.md)** (including the Milestone 3 addendum on `correctedValue`, `CONTRADICTED_CAUSAL_PROSE`, and L3 endpoint grounding).
- **[ADR 0002 — Direct `AsyncDuckDB` with locally bundled WASM](./docs/decisions/0002-direct-async-duckdb-local-wasm.md)** — single worker, local Vite `?url` assets, built-in `read_csv` with shared typed schema (`event_date DATE`), zero external CDN or extension requests.
- **Strict TypeScript monorepo** (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`): [`packages/engine`](./packages/engine), [`packages/tokens`](./packages/tokens), [`apps/web`](./apps/web).

### Tests, evals & CI

- **Unit & integration tests (`pnpm test`):** Vitest across `@receipts/tokens`, `@receipts/engine` (real DuckDB-WASM in Node), and `@receipts/web`.
- **Verifier eval suite (`pnpm eval`):** 12 cases in [`packages/engine/evals/claims.json`](./packages/engine/evals/claims.json) (4 honest, 4 traps, 4 variants including `PHANTOM_SEGMENT`, `VALUE_MISMATCH`, and `OVERLAPPING_WINDOWS`), enforced in CI.
- **Cross-browser E2E (`pnpm test:e2e`):** Playwright tests across Chromium, Firefox, and WebKit running against `pnpm preview:prod` (the exact `vercel.json` CSP and `application/wasm` headers).

### Accessibility & responsive craft

- **`@axe-core/playwright`:** 0 `serious` or `critical` WCAG 2.1 AA violations across all 5 core views (initial, pinned, rejected, unrecognized query, Liar Mode revealed).
- **Keyboard & motion:** Skip-to-results link, full Tab/Enter flow without a mouse, single `aria-live="polite"` stamp region, and `prefers-reduced-motion: reduce` disables tear-off animations.
- **Mobile (`375×812`):** Zero horizontal scroll, full-width receipt, ≥ 44×44 px touch targets, collapsible SQL/AST inspector.

### Measured performance & hosting

- **DuckDB-WASM query latency (`pnpm bench` — Node, Apple M1 Pro, 25,525 rows, 15 runs after warm-up):**
  - DE conversion, period over period: **2.7 ms** median (3.2 ms p95)
  - DE conversion by device (Simpson check): **3.6 ms** median (4.9 ms p95)
  - All 10 EU markets breakdown: **3.2 ms** median (4.0 ms p95)
  - Cold start (generate + load CSV): **~700 ms**
- **Lighthouse CI (mobile, production build via `pnpm preview:prod`):**
  - **Accessibility:** `100` (CI threshold ≥ 100)
  - **Best Practices:** `100` (CI threshold ≥ 95)
  - **Performance:** `100` (`FCP 0.9 s`, `LCP 0.9 s`, `TBT 0 ms`, `CLS 0`) — DuckDB-WASM boots in a Web Worker without blocking paint; total transfer is dominated by `duckdb-eh.wasm` (`34.2 MB` raw / `~7.7 MB` gzip).
- **Bundle & hosting:** Shipping only `duckdb-eh.wasm` (supported by Chromium, Firefox, and WebKit) cut `apps/web/dist` from **72 MB → 34 MB**. Target host is **Vercel** (Cloudflare Pages enforces a 25 MiB per-file cap); see [`docs/deploy.md`](./docs/deploy.md).

---

## Roadmap

- [x] **1 · Engine** — monorepo, tokens, seeded dataset, typed AST and SQL compiler, DuckDB-WASM runner, three-layer verifier, tests, CI.
- [x] **2 · Product** — Vite app, editable query sentence, SQL/AST/rows inspector, shareable URLs, compact mode, deterministic NL → AST, direct `AsyncDuckDB` with local WASM.
- [x] **3 · Receipts & Liar Mode** — `buildClaimFromResult`, thermal `<Receipt>` with SHA-256 ID and stamps, `correctedValue`, `CONTRADICTED_CAUSAL_PROSE`, Tear & Pin (`P` + `localStorage`), 4-trap Liar Mode, 12-case `pnpm eval` in CI.
- [x] **4 · Launch readiness** — axe-core WCAG AA audit, full keyboard & reduced-motion E2E, mobile 375×812 layout, Chromium/Firefox/WebKit E2E, `vercel.json` + CSP `preview:prod`, Lighthouse CI, demo GIF/MP4, deploy & writing drafts.
- [ ] **Next · Optional LLM adapter** — pluggable BYOK / serverless structured-output adapter returning `StructuredClaim` objects into the exact same `verifyClaim()` pipeline.
