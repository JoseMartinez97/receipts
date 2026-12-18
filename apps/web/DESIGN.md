# Design System — receipts (F1 Pit-Wall Telemetry & Thermal Receipt)

## Visual World

**F1 Pit-Wall Broadcast Console + Physical Thermal Receipt.**
Inspired by Formula 1 broadcast timing graphics without using any F1, FIA, or team trademarks, logos, or official constructor branding colours. The workspace uses a deep carbon-slate telemetry desk framed with racing-red (`#E10600`) corner brackets and timing rails, while every audited scalar claim prints onto a high-contrast light-paper thermal receipt (`#FAFBFD`) that lifts physically off the dark console as verifiable evidence.

## Colour Tokens (`packages/tokens/src/tokens.ts`)

| Role                | Token                              | Value                 | Usage                                                      |
| ------------------- | ---------------------------------- | --------------------- | ---------------------------------------------------------- |
| Canvas (Editorial)  | `--rc-bg-canvas`                   | `#0D0E14`             | Primary tarmac console background                          |
| Surface (Editorial) | `--rc-bg-surface`                  | `#151720`             | Pit-wall cards & SQL inspector                             |
| Elevated            | `--rc-bg-elevated`                 | `#1E212E`             | Secondary buttons & active inspector tabs                  |
| Border              | `--rc-border-default`              | `#2D3244`             | Hairline telemetry dividers                                |
| Primary Ink         | `--rc-ink-primary`                 | `#F4F6FA`             | Primary text on dark console                               |
| Secondary Ink       | `--rc-ink-secondary`               | `#B8C0D4`             | Supporting labels & table headers                          |
| Muted Ink           | `--rc-ink-muted`                   | `#96A0B8`             | Uppercase telemetry metadata (≥5.8:1 AA)                   |
| Broadcast Red       | `--rc-f1-red`                      | `#E10600`             | 3px topbar speed track, corner brackets, brand slash       |
| Primary Action Red  | `--rc-f1-red-btn`                  | `#C90500`             | Primary CTAs & active mode tabs (≥5.5:1 with `#FFF`)       |
| Sector Purple       | `--rc-f1-purple`                   | `#C084FC`             | Execution latency (`ms`) & context metadata                |
| Thermal Paper       | `--rc-sheet-surface`               | `#FAFBFD`             | Light-scheme physical receipt card (`color-scheme: light`) |
| Thermal Ink         | `--rc-sheet-ink-primary`           | `#11131A`             | Primary receipt numerals & headings                        |
| Verified (Paper)    | `--rc-status-verified-ink` / `-bg` | `#0B5E36` / `#E9F8F0` | `VERIFIED` stamp & `S1`/`S2`/`S3` green sector             |
| Caveat (Paper)      | `--rc-status-warning-ink` / `-bg`  | `#8A4500` / `#FFF7E6` | `VERIFIED WITH CAVEATS` stamp & yellow sector              |
| Rejected (Paper)    | `--rc-status-rejected-ink` / `-bg` | `#A8121B` / `#FDEEEF` | `REJECTED` stamp, struck-through claims & red sector       |

## Typography (Self-Hosted WOFF2 — Zero External Network Calls)

- **UI & Display:** `"Titillium Web"` (`400`, `600`, `700`, `900`) served locally from `apps/web/public/fonts/titillium-web-*.woff2` via `apps/web/src/fonts.css`.
- **Telemetry, Receipts & SQL:** `"JetBrains Mono"` variable WOFF2 (`400 700`) served locally from `apps/web/public/fonts/jetbrains-mono-*.woff2`, with `font-variant-numeric: tabular-nums` and `"tnum" 1, "zero" 1` everywhere numbers appear.

## Signature Components & Motion

- **Topbar Speed Track:** Sticky carbon header with 3px `#E10600` bottom border and GPU-composited light sweep (`speed-track-sweep`), angled brand slash, and live WASM telemetry status pill.
- **Motorsport Corner-Cut Cards:** `.card` panels with `border-top-right-radius: 12px` and a crisp 2px racing-red top-right corner bracket.
- **3-Sector Micro-Sector Verification Strip:** Inside every `.receipt-paper`, `S1 · L1`, `S2 · L2`, and `S3 · L3` lock in with staggered 60ms transform transitions (`sector-lock`) using green/amber/red status plus explicit symbols (`✓`, `⚠`, `✗`).
- **Stewards' Stamp Impact:** `.receipt-stamp` lands with an exponential spring scale (`stamp-impact`, starting at `opacity: 1` to preserve WCAG AA contrast on every frame).
- **Tyre Compound Rings:** Breakdown tables grouped by `compound` display colour-coded rings (`SOFT`, `MEDIUM`, `HARD`, `INTERMEDIATE`, `WET`) paired with text labels.
- **Reduced Motion & Forced Colors:** All animations and transitions collapse to `none` / `0ms` under `@media (prefers-reduced-motion: reduce)`, and `@media (forced-colors: active)` enforces `CanvasText` structural borders.
