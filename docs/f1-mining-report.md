# Phase 5A — F1 Data Mining & Game Feasibility Report

- **Date:** 2026-12-17
- **Snapshot:** `data/f1/*.csv.gz` (`2023`–`2025` OpenF1 snapshot, `1.18 MB` total compressed, [ADR 0003](decisions/0003-f1-data-source.md))
- **Miner Output:** [`data/f1/puzzles.json`](../data/f1/puzzles.json) (`81` stored verified puzzles; `81/81` SQL queries verified in Node DuckDB-WASM)

---

## 1. Snapshot Summary

- **Sessions covered:** **70** Grands Prix + **18** Sprints (`2023`–`2025`; 1 cancelled GP skipped: 2023 Imola `session_key=9086`).
- **Lap cleaning funnel (`laps.csv.gz`):** `77,373` raw GP laps → `66,484` clean racing laps after removing missing/non-positive durations (`258`), Lap 1 (`1,312`), pit out-laps (`2,902`), pit in-laps (`2,284`), and Safety Car / VSC / Red Flag neutralized laps (`4,133`).
- **Format:** Gzipped CSV (`.csv.gz`, `1.18 MB` total) rather than Parquet because `@duckdb/duckdb-wasm` v1.29 does not bundle Parquet natively offline without calling `extensions.duckdb.org`.

---

## 2. Mined Trap Counts (All Verified in DuckDB)

| Trap Type (`type`)        | Mined Sub-category                                                      | Criteria                                                                      | Verified Count in DB | Stored in `puzzles.json` |
| :------------------------ | :---------------------------------------------------------------------- | :---------------------------------------------------------------------------- | -------------------: | -----------------------: |
| `SIMPSON_PARADOX`         | Single-race teammate pairs (`compound`)                                 | `≥ 3` clean laps/compound, `≥ 0.03s` per-compound lead, `≥ 0.03s` overall lag |                **9** |                        9 |
| `SIMPSON_PARADOX`         | _(Relaxed reference only: `≥ 2` laps, `≥ 0.01s` — includes 2-lap DNFs)_ | `≥ 2` clean laps/compound, `≥ 0.01s`                                          |               _(13)_ |                        — |
| `SIMPSON_PARADOX`         | Single-race constructor pairs (`compound`)                              | `≥ 8` laps/compound, all shared compounds, `≥ 0.05s` per compound & overall   |                **5** |                        5 |
| `SIMPSON_PARADOX`         | Single-race cross-team driver pairs (`compound`)                        | `≥ 5` laps/compound, all shared compounds, `≥ 0.05s` per compound & overall   |               **49** |                        — |
| `SIMPSON_PARADOX`         | Single-race weather (`dry` vs `wet`)                                    | `≥ 3` dry + `≥ 3` wet laps per teammate                                       |                **0** |                        0 |
| `AVG_OF_RATIOS`           | Driver season race pace (`avg_of_race_means` vs weighted)               | `≥ 5` races, `\|unweighted - weighted\| ≥ 0.15s`                              |               **64** |                       20 |
| `AVG_OF_RATIOS`           | Team season race pace (`avg_of_race_means` vs weighted)                 | `≥ 5` races, `\|unweighted - weighted\| ≥ 0.15s`                              |               **30** |                        — |
| `AVG_OF_RATIOS`           | Team season pit-lane time (`avg_of_race_means` vs weighted)             | `≥ 5` races, `lane_duration_s ∈ [15, 45]`, `\|diff\| ≥ 0.10s`                 |               **24** |                       12 |
| `INCOMPARABLE_WINDOWS`    | Mid-season points (`2025 R1–R12`) vs full prior season (`2024` 24 rds)  | Drivers with `≥ 40` pts in 2024 & scoring in 2025 R1–R12                      |               **10** |                       10 |
| `INCOMPARABLE_WINDOWS`    | Unequal dry stint lengths (`≤ 10` laps vs `≥ 25` laps, same GP)         | `≥ 5` clean laps, `≥ 1.5s` pace difference                                    |               **39** |                       15 |
| `UNGROUNDED_PROSE_NUMBER` | Curated base sporting facts (clean 2023–2025 stats)                     | Scalar GP results, podiums, championship points & green-flag race pace        |       **10 curated** |                       10 |
| **Total stored / mined**  |                                                                         | _(Sum of non-overlapping subsets mined above: ~230+ non-trivial traps)_       |                      |                   **81** |

---

## 3. Top 10 Simpson's Paradox Cases (One Line Each)

Ranked across our **9 single-race teammate compound** cases plus our cleanest **constructor-vs-constructor** case (`2024 Spa`, `#4` below alongside teammates):

1. **2023 Dutch GP — Lawson vs Tsunoda (AlphaTauri):** `LAW` beat `TSU` on both `INTERMEDIATE` (`88.160s` vs `88.694s`, `+0.534s`) and `SOFT` (`75.994s` vs `77.085s`, `+1.091s`), yet averaged `0.126s` slower overall (`80.266s` vs `80.140s`).
2. **2023 Dutch GP — Gasly vs Ocon (Alpine):** `GAS` beat `OCO` on both `INTERMEDIATE` (`+0.307s`) and `SOFT` (`+0.447s`), yet averaged `0.175s` slower overall (`79.229s` vs `79.054s`) due to running more wet laps.
3. **2025 Qatar GP — Bearman vs Ocon (Haas F1 Team):** `BEA` beat `OCO` on both `HARD` (`+0.434s`) and `MEDIUM` (`+0.302s`), yet averaged `0.196s` slower overall (`87.269s` vs `87.074s`) because `26/32` of his laps were on the slower `MEDIUM`.
4. **2024 Belgian GP — Williams vs Alpine (Constructors):** Williams beat Alpine on both `HARD` (`+0.250s`, 39 vs 61 laps) and `MEDIUM` (`+0.281s`, 39 vs 17 laps), yet trailed `0.333s` overall (`109.605s` vs `109.272s`).
5. **2024 British GP — Stroll vs Alonso (Aston Martin):** `STR` beat `ALO` on both `INTERMEDIATE` (`+0.188s`) and `MEDIUM` (`+0.260s`), yet averaged `0.192s` slower overall (`95.071s` vs `94.879s`) from stint weighting.
6. **2023 Austrian GP — Stroll vs Alonso (Aston Martin):** `STR` beat `ALO` on both `HARD` (`+0.621s`, 35 vs 10 laps) and `MEDIUM` (`+0.176s`, 26 vs 53 laps), yet averaged `0.037s` slower overall (`70.199s` vs `70.163s`).
7. **2023 Monaco GP — Hamilton vs Russell (Mercedes):** `HAM` beat `RUS` on both `HARD` (`+0.594s`, 20 vs 51 laps) and `INTERMEDIATE` (`+0.149s`, 23 vs 23 laps), yet averaged `0.060s` slower overall (`83.451s` vs `83.391s`).
8. **2024 Miami GP — Sainz vs Leclerc (Ferrari):** `SAI` beat `LEC` on both `HARD` (`+0.111s`, 25 vs 31 laps) and `MEDIUM` (`+0.132s`, 24 vs 17 laps), yet averaged `0.079s` slower overall (`92.324s` vs `92.245s`).
9. **2025 Azerbaijan GP — Stroll vs Alonso (Aston Martin):** `STR` beat `ALO` on both `HARD` (`+0.267s`, 13 vs 29 laps) and `MEDIUM` (`+0.096s`, 32 vs 16 laps), yet averaged `0.453s` slower overall (`107.076s` vs `106.622s`).
10. **2023 Spanish GP — Alonso vs Stroll (Aston Martin):** `ALO` beat `STR` on both `HARD` (`+0.525s`, 21 vs 31 laps) and `SOFT` (`+0.031s`, 40 vs 30 laps), yet averaged `0.043s` slower overall (`80.121s` vs `80.078s`).

---

## 4. Daily Game Viability (5 Rounds/Day × 60 Days = 300 Rounds)

- **Short answer:** **Conditional yes across the 4+ categories, NO if every day requires a unique intra-team Simpson paradox.**
- **The math:**
  - Across 70 GP races (2023–2025), there are only **9** clean single-race teammate compound Simpson cases (+ **5** constructor pairs = **14** intra-team/constructor cases). Even adding all **49** cross-team single-race driver pairs only brings raw `SIMPSON_PARADOX` supply to **63** cases—barely 1 per day for 60 days, with zero buffer and noisy cross-team mismatches.
  - Meanwhile, the other traps have deep supply: **118** `AVG_OF_RATIOS` cases (`64` driver pace + `30` team pace + `24` team pit-lane), **49** mined `INCOMPARABLE_WINDOWS` cases (`10` mid-season R1–R12 traps, easily multiplied across R6/R10/R15/team windows + `39` stint traps), and **hundreds** of parameterized `UNGROUNDED_PROSE_NUMBER` facts + honest **Verified Control Claims** (non-traps!).
- **Recommended game structure for Phase 5B:**
  1. Do **not** hard-code `"every daily slate has 1 of each trap"`. Instead, include **True/Verified Control Claims** (otherwise players just guess "rejected" blindly) and make `SIMPSON_PARADOX` a high-value special round appearing ~1–2 times per week, or add **multi-round / circuit-normalized pace** Simpsons to stretch supply cleanly.
  2. With varied slate mixes (`True Control` + `AVG_OF_RATIOS` + `INCOMPARABLE_WINDOWS` + `UNGROUNDED_PROSE_NUMBER` + weekly `SIMPSON_PARADOX`), 2023–2025 comfortably feeds **60+ unique 5-round daily games (`300` rounds)** without dull repetition.

---

## 5. Required AST & Verifier Extensions for Phase 5B

Moving from checkout percentages (`ratio_of_sums` vs `avg_of_ratios`, ISO calendar dates) to F1 telemetry/results requires concrete schema changes in `@receipts/engine`:

- **New metrics (`QueryAST` discriminated union):**
  - `avg_lap_time` (`seconds`): methods `"weighted"` (weighted lap average) vs forbidden `"avg_of_race_means"` (unweighted average of per-race means → triggers `AVG_OF_RATIOS`).
  - `avg_pit_lane_time` (`seconds`): methods `"weighted"` vs `"avg_of_race_means"` (with clean green-flag bounds `15s–45s`).
  - `points_total` (`points`) & `points_per_round` (`points/race`): detects counting-window mismatches across unequal race/round spans.
  - `gp_wins` / `gp_podiums` / `clean_lap_count` (`count`).
- **New dimensions (`filters` & `groupBy` & Simpson stratification):**
  - `season` (`2023 | 2024 | 2025`), `round_number` / `race`, `circuit_short_name`, `driver_code`, `team_name`, `compound` (`SOFT | MEDIUM | HARD | INTERMEDIATE | WET`), `weather` (`dry | wet`), `stint_number`, `session_name` (`Race | Sprint`).
- **Comparison model (`entityA` vs `entityB` + race/season windows):**
  - Checkout only compared `window` vs `comparisonWindow` (two date ranges). F1 claims usually compare **Driver A vs Driver B** (Simpson), **Method A vs Method B**, or **Rounds `1..12` in 2025 vs Rounds `1..24` in 2024** (`INCOMPARABLE_WINDOWS` by round count or stint-lap count rather than ISO day count).

---

## 6. Risks: Data Gaps, Anomaly Races & Licensing

1. **Upstream OpenF1 `points` bugs in 2023 (verified):**
   - `2023 R2 Saudi Arabia` (`VER` finished P2 with `0` points instead of `18`/`19`).
   - `2023 R18 USA / Austin` (`9` top-10 finishers show `0` points, matching OpenF1's post-DSQ result ingestion anomaly).
   - **2024 and 2025 have 0 points anomalies** across all 48 Grands Prix and 12 Sprints (`results.csv.gz` sums match official FIA standings, e.g., 2024 VER `437`, 2025 NOR `423` / VER `421` / McLaren `833`). Any championship-points puzzles must exclude `2023 R2` & `2023 R18` or scope to 2024–2025.
2. **Truncated lap stream (`2025 R6 Miami`):**
   - OpenF1 `/v1/laps` for `session_key=10033` returned only `559` raw laps (`~33` laps per finisher in a 57-lap race). Puzzles touching lap counts or full-race averages should exclude Miami 2025.
3. **Inconsistent `pit_stops` telemetry & pit-lane outliers:**
   - `stop_duration_s` (stationary stop) is `0/693` in 2023, `149/825` (18.1%) in 2024, and `702/821` (85.5%) in 2025. `lane_duration_s` covers all seasons (`2,339/2,339`), but includes Safety Car pit-lane transits (`12.8s`) and Red Flag pit pauses (`2,485.9s` in 2023, `2,394.0s` in 2024) — mandatory `[15s, 45s]` filtering is required.
4. **Weird races & Race Control subtlety:**
   - Wet/Red-Flag races (`2023 Australia` 3 Red Flags, `2023 Zandvoort`, `2024 Brazil`, `2025 Silverstone`) mix rain tyres and restarts; moreover, OpenF1 emits `flag: "CLEAR"` for `"CLEAR IN TRACK SECTOR X"` _during_ active Safety Cars (`2025 Baku`), so neutralization parsers must match `"TRACK CLEAR"` / `"SESSION STARTED"` rather than generic `CLEAR` flags.
   - Tiny samples (`2024 Japan ZHO vs BOT`: `2` laps before DNF) produce fake Simpson flips unless guarded by `min_laps >= 3–5`.
5. **Licensing & trademark boundary (`CC BY-NC-SA 4.0`):**
   - Redistributing OpenF1's snapshot legally requires keeping the app strictly **non-commercial**, preserving attribution to OpenF1 and `CC BY-NC-SA 4.0` on `data/f1/`, keeping lies strictly within **sporting performance**, and never shipping F1/team trademarks, logos, headshots, or official team branding.
