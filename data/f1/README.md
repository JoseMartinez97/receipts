# F1 Snapshot Dataset (2023–2025)

- **Source:** [OpenF1](https://openf1.org) (`https://api.openf1.org/v1`)
- **Downloaded:** `2026-12-17T08:52:23.931Z`
- **Data License:** [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) (Attribution-NonCommercial-ShareAlike 4.0 International)
- **Generator:** [`scripts/f1/fetch.ts`](../../scripts/f1/fetch.ts)

> **License & Trademark Notice:** While the application source code in this repository is MIT-licensed, the dataset files under `data/f1/` are derived from OpenF1 and licensed strictly for **non-commercial use** under **CC BY-NC-SA 4.0**. Modifications applied during snapshot creation are documented below. OpenF1 and this repository are unofficial and not affiliated with Formula One World Championship Limited, Formula One Management, FIA, or Formula One Licensing B.V. All driver portraits (`headshot_url`), official brand hex colours (`team_colour`), logos, and trademarked visual assets were stripped during extraction.

## Format & Size

`@duckdb/duckdb-wasm` (`v1.29.0`) does not statically link the `parquet` extension—loading Parquet triggers an external fetch to `extensions.duckdb.org`, which violates our offline / strict `connect-src 'self'` CSP constraint ([ADR 0002](../docs/decisions/0002-direct-async-duckdb-local-wasm.md)). Gzipped CSV (`read_csv('...csv.gz')`) is built into the core WASM bundle with zero external requests.

| File               |   Rows |  Size (bytes) | Coverage                              |
| :----------------- | -----: | ------------: | :------------------------------------ |
| `races.csv.gz`     |     88 |         2,291 | 70 Grands Prix + 18 Sprints (2023–25) |
| `drivers.csv.gz`   |  1,756 |         6,981 | Driver/team roster per session        |
| `results.csv.gz`   |  1,756 |        22,446 | Official finishing positions & points |
| `stints.csv.gz`    |  3,977 |        26,248 | Tyre compound stints (GP races)       |
| `pit_stops.csv.gz` |  2,339 |        22,334 | Pit lane events (GP races)            |
| `laps.csv.gz`      | 66,484 |     1,153,865 | Cleaned racing laps (GP races)        |
| **Total (CSV.GZ)** |        | **1,234,165** | **1.18 MB**                           |

_(1 cancelled GP session skipped: 2023 Italy / Imola `session_key=9086`.)_

## Lap Cleaning Funnel (`laps.csv.gz`)

Starting from **77,373** raw Grand Prix laps across 70 held races (`2023`–`2025`), sequential exclusion filters remove non-representative laps:

| Step | Filter                                               | Removed (sequential) | Independent matches |  Remaining |
| :--- | :--------------------------------------------------- | -------------------: | ------------------: | ---------: |
| 0    | Raw GP laps fetched                                  |                    — |                   — |     77,373 |
| 1    | Missing / non-positive `lap_duration`                |                  258 |                 258 |     77,115 |
| 2    | Lap 1 (`lap_number = 1`, standing start & traffic)   |                1,312 |               1,394 |     75,803 |
| 3    | Pit out-laps (`is_pit_out_lap` or `stint.lap_start`) |                2,902 |               2,953 |     72,901 |
| 4    | Pit in-laps (`pit.lap_number` or pre-out-lap)        |                2,284 |               2,908 |     70,617 |
| 5    | Neutralized laps (Safety Car, VSC, or Red Flag)      |                4,133 |               5,864 | **66,484** |

## Table Schemas

### `races.csv.gz`

- `session_key` (`INTEGER`), `meeting_key` (`INTEGER`), `season` (`INTEGER`), `round_number` (`INTEGER`), `session_name` (`'Race' | 'Sprint'`), `meeting_name` (`VARCHAR`), `country_name` (`VARCHAR`), `circuit_short_name` (`VARCHAR`), `location` (`VARCHAR`), `date_start` (`DATE`), `is_wet_race` (`BOOLEAN`), `has_safety_car` (`BOOLEAN`), `avg_air_temp_c` (`DOUBLE`), `avg_track_temp_c` (`DOUBLE`)

### `drivers.csv.gz`

- `session_key` (`INTEGER`), `season` (`INTEGER`), `driver_number` (`INTEGER`), `driver_code` (`VARCHAR`), `full_name` (`VARCHAR`), `first_name` (`VARCHAR`), `last_name` (`VARCHAR`), `team_name` (`VARCHAR`), `country_code` (`VARCHAR`)

### `results.csv.gz`

- `session_key` (`INTEGER`), `season` (`INTEGER`), `round_number` (`INTEGER`), `session_name` (`'Race' | 'Sprint'`), `driver_number` (`INTEGER`), `driver_code` (`VARCHAR`), `team_name` (`VARCHAR`), `position` (`INTEGER`), `number_of_laps` (`INTEGER`), `points` (`DOUBLE`), `dnf` (`BOOLEAN`), `dns` (`BOOLEAN`), `dsq` (`BOOLEAN`), `duration_s` (`DOUBLE`), `gap_to_leader_s` (`DOUBLE`)

### `stints.csv.gz`

- `session_key` (`INTEGER`), `season` (`INTEGER`), `driver_number` (`INTEGER`), `driver_code` (`VARCHAR`), `team_name` (`VARCHAR`), `stint_number` (`INTEGER`), `compound` (`VARCHAR`), `lap_start` (`INTEGER`), `lap_end` (`INTEGER`), `stint_laps` (`INTEGER`), `tyre_age_at_start` (`INTEGER`)

### `pit_stops.csv.gz`

- `session_key` (`INTEGER`), `season` (`INTEGER`), `round_number` (`INTEGER`), `country_name` (`VARCHAR`), `circuit_short_name` (`VARCHAR`), `session_name` (`VARCHAR`), `driver_number` (`INTEGER`), `driver_code` (`VARCHAR`), `team_name` (`VARCHAR`), `lap_number` (`INTEGER`), `lane_duration_s` (`DOUBLE`), `stop_duration_s` (`DOUBLE`), `pit_duration_s` (`DOUBLE`)

### `laps.csv.gz`

- `session_key` (`INTEGER`), `season` (`INTEGER`), `round_number` (`INTEGER`), `session_name` (`'Race'`), `country_name` (`VARCHAR`), `circuit_short_name` (`VARCHAR`), `driver_number` (`INTEGER`), `driver_code` (`VARCHAR`), `team_name` (`VARCHAR`), `lap_number` (`INTEGER`), `lap_duration_s` (`DOUBLE`), `sector_1_s` (`DOUBLE`), `sector_2_s` (`DOUBLE`), `sector_3_s` (`DOUBLE`), `stint_number` (`INTEGER`), `compound` (`VARCHAR`), `tyre_age_laps` (`INTEGER`), `weather` (`'dry' | 'wet'`), `rainfall` (`INTEGER`), `track_temp_c` (`DOUBLE`), `air_temp_c` (`DOUBLE`)
