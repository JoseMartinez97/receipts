# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are Engineering Managers, Product/Design Engineers, and recruiters evaluating technical craft in a 60-second portfolio review, alongside Formula 1 fans running weekend race debriefs or quick mobile check-ins for the Daily Audit game.

## Product Purpose

`receipts` makes AI-style analytical claims auditable on real 2023–2025 Formula 1 telemetry. Every scalar claim prints a verifiable thermal receipt backed by typed ASTs, live DuckDB-WASM SQL, and a deterministic 3-layer verifier (`L1 execution`, `L2 methodology`, `L3 grounding`) so visitors can spot statistical traps in seconds.

## Positioning

Unlike static dashboards or unverified LLM summaries, every claim is compiled from a typed `QueryAST` to DuckDB SQL, executed locally in the browser against 66,484 real green-flag laps from OpenF1 (2023–2025), and stamped `VERIFIED`, `VERIFIED WITH CAVEATS`, or `REJECTED` with live SQL, AST, and source-row inspection—plus a 5-round Daily Audit game and Liar Mode demonstrating real F1 statistical traps.

## Operating Context

- Primary desktop usage during a 60-second portfolio inspection or post-race debrief (1280×800 and 800×600 viewports, KPI + stamp visible above the fold).
- Secondary mobile usage (375×812) for quick Daily Audit check-ins with ≥44×44 touch targets and collapsible inspector.
- Three top-level modes: **Explorer** (default landing view, preloaded with Lawson vs Tsunoda at the 2023 Dutch GP), **Daily Audit (5 rounds)**, and **Liar Mode** (4 real F1 traps).

## Capabilities and Constraints

- Zero external runtime network calls: strict `connect-src 'self'` CSP in `vercel.json`; DuckDB-WASM (`duckdb-eh.wasm`) and OpenF1 `.csv.gz` tables are bundled locally; any custom fonts must be self-hosted locally in `apps/web`.
- Zero official F1, FIA, or team trademarks, logos, headshots, or official team branding colours. OpenF1 CC BY-NC-SA 4.0 attribution must remain visible.
- Lies and traps cover sporting performance only (never personal, health, or conduct claims).
- All user-facing copy in English.
- Keep existing product features intact: natural-language input, editable query sentence, Editorial/Compact density toggle, Inspector (`SQL`, `AST`, `Source Rows`), Share URL, Tear & Pin (`P` shortcut, `localStorage`), Daily Audit persistence, and all Playwright/Vitest contracts.

## Brand Commitments

- Name: `receipts` (`F1 Telemetry Audit · OpenF1 2023–25`).
- Thermal receipt metaphor is core to the product identity: every audited scalar claim prints as a structured receipt with deterministic hash ID, 3 verification layers, and final stamp.

## Evidence on Hand

- Real 2023–2025 OpenF1 snapshot in `data/f1/*.csv.gz` (66,484 clean laps across 70 GPs + 18 Sprints, 1,756 results, 2,339 pit stops, 3,977 stints) and mined puzzles in `data/f1/puzzles.json`.
- 14 deterministic verifier evals (`packages/engine/evals/claims.json`) and 27 cross-browser Playwright E2E tests.

## Product Principles

- **Auditability over decoration:** numbers, methodology checks, and SQL provenance lead every screen.
- **Fast comprehension:** a visitor should understand the mechanism and verify or reject a claim within seconds on first load.
- **Zero-trust honesty:** rejected numbers are visually invalidated alongside the recomputed truth; caveats never masquerade as clean passes.
- **Zero external runtime dependencies:** everything executes deterministically in the browser.

## Accessibility & Inclusion

- WCAG 2.1 AA minimum (≥4.5:1 contrast for normal text, zero serious/critical `@axe-core/playwright` violations across all 6 views).
- Full keyboard navigation (`Tab`, `Enter`, `P` shortcut guarded outside inputs, Skip to results link, visible `:focus-visible`).
- Status never relies on colour alone (text + symbol + single `aria-live="polite"` stamp announcement).
- Respect `prefers-reduced-motion: reduce`.
