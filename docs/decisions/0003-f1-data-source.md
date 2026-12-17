# ADR 0003 — Choose OpenF1 as the F1 data source for offline snapshots

- **Status:** accepted
- **Date:** 2026-12-17

## Context

Phase 5 explores migrating `receipts` from synthetic checkout data to real Formula 1 timing, strategy, and race-result data while preserving our core runtime constraint: **the browser app must make zero external API or CDN requests at runtime** (strict `connect-src 'self'` CSP, deterministic local DuckDB-WASM execution).

That requires downloading data once in an offline script (`scripts/f1/fetch.ts`) and committing a cleaned, normalized snapshot under `data/f1/` in a public GitHub repository. We evaluated three community F1 data projects—**OpenF1**, **Jolpica-F1**, and **FastF1**—on licensing, snapshot redistribution permission in a public repo, and analytical coverage (seasons, lap times & sectors, tyre stints/compounds, weather, pit stops, safety cars/neutralizations, results & points).

## Comparison

### 1. OpenF1 (`https://openf1.org`, `https://github.com/br-g/openf1`)

- **License & Terms of Use:**
  - Website footer (`https://openf1.org/`) and repository `LICENSE` (`https://github.com/br-g/openf1/blob/main/LICENSE`): **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)** (`https://creativecommons.org/licenses/by-nc-sa/4.0/`).
  - Verbatim grant (`LICENSE`, Section 2(a)(1)):
    > "the Licensor hereby grants You a worldwide, royalty-free, non-sublicensable, non-exclusive, irrevocable license to exercise the Licensed Rights in the Licensed Material to: a. reproduce and Share the Licensed Material, in whole or in part, for NonCommercial purposes only; and b. produce, reproduce, and Share Adapted Material for NonCommercial purposes only."
  - Verbatim FAQ (`https://openf1.org/#faq`):
    > "OpenF1 is intended for educational purposes, personal learning projects, research, and non-commercial fan engagement. For other use cases, please contact us to discuss appropriate licensing and ensure compliance with all applicable rights."
    > "Data is available from the 2023 season onwards."
    > "The free tier allows 3 req/s and 30 req/min, plenty for most projects."
    > "Outside of this window [live sessions ±30 min], data is classified as historical and is free to access."
- **Public-repo snapshot redistribution:** **Permitted (non-commercial + ShareAlike + attribution)** under CC BY-NC-SA 4.0 Section 2(a)(1), subject to Section 3(a)–(b) conditions (retain attribution/URL/notice of changes, and license the adapted `data/f1/` snapshot under CC BY-NC-SA 4.0). OpenF1's footer adds the standard disclaimer that it is unofficial and `"All data provided by this platform is aggregated from public sources and is intended solely for non-commercial analysis and fan engagement"`, and Section 2(i) grants only rights the licensor holds authority to license—meaning downstream users must avoid F1 trademarks, driver portraits, or commercial resale.
- **Coverage (2023–2025 verified live against `api.openf1.org/v1`):**
  - Seasons: 2023 onward (2023: 23 race entries including canceled Imola `session_key=9086`; 2024: 24 races; 2025: 24 races).
  - Laps & sectors: `/v1/laps` (`lap_number`, `lap_duration`, `duration_sector_1..3`, `is_pit_out_lap`, `date_start`).
  - Tyre compounds & stints: `/v1/stints` (`stint_number`, `lap_start`, `lap_end`, `compound`, `tyre_age_at_start`).
  - Pit stops: `/v1/pit` (`lap_number`, `lane_duration`, `stop_duration`, `pit_duration`). Note: includes pit-lane drive-throughs during Safety Cars where `stop_duration` is `null`.
  - Weather: `/v1/weather` (`date`, `rainfall`, `air_temperature`, `track_temperature`, `humidity`, `wind_speed`).
  - Safety Car / VSC / Flags: `/v1/race_control` (`lap_number`, `category` including `"SafetyCar"`, `flag`, `message`).
  - Drivers, teams & results: `/v1/drivers`, `/v1/sessions`, `/v1/session_result` (`position`, `number_of_laps`, `points`, `dnf`, `dns`, `dsq`, `duration`, `gap_to_leader`).
- **Quality:** High resolution from F1 timing feeds, consistent JSON/CSV REST schema. Needs filtering for pit in-laps/out-laps, Lap 1, canceled sessions, SC/VSC laps, and `stop_duration IS NULL` pit-lane transits.

### 2. Jolpica-F1 (`https://github.com/jolpica/jolpica-f1`, `http://api.jolpi.ca/ergast/f1/`)

- **License & Terms of Use:**
  - Repository code (`https://github.com/jolpica/jolpica-f1/blob/main/LICENSE`): **Apache License 2.0**.
  - API & Database Terms (`https://github.com/jolpica/jolpica-f1/blob/main/TERMS.md`):
    > "The API is freely available for **non-commercial use**."
    > "The data is licensed under Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)."
    > "**Reselling the API's data without prior written consent and a commercial license is strictly prohibited.** Without these, you may not wrap, proxy, mirror, or repackage the API's data and charge for access or use..."
  - Database dumps (`https://github.com/jolpica/jolpica-f1/blob/main/docs/database_dumps.md`):
    > "Exports of our F1 database include all historical race data, driver information, constructor details, and championship standings."
    > "Dumps available for download 14 days after they are uploaded / (Unchanged from API access) Data freely available for non-commercial use"
- **Public-repo snapshot redistribution:** Permitted for **non-commercial** use under **CC BY-NC-SA 4.0** (attribution + ShareAlike, no API proxying/mirroring or commercial resale). Rate limits (`docs/rate_limits.md`): 4 req/s, 500 req/hr unauthenticated, requires custom `User-Agent`.
- **Coverage (1950–2025 verified in `jolpica/formula_one/models/`):**
  - Covers circuits, seasons, races, qualifying, sprints, lap times (`laps`), pit stops (`pitstops`), race results, points, and driver/constructor standings.
  - **Missing:** Tyre compounds and stints, weather / rainfall, sector times, and safety car / VSC / race-control flags.
- **Quality:** Clean curated historical database and Ergast-compatible schema, but lacks the segment variables (`compound`, `weather`, `safety_car`) needed for our Simpson's paradox traps and clean race-pace filtering.

### 3. FastF1 (`https://docs.fastf1.dev`, `https://github.com/theOehrly/Fast-F1`)

- **License & Terms of Use:**
  - Package code (`https://github.com/theOehrly/Fast-F1/blob/main/LICENSE`): **MIT License** (`"Copyright (c) 2026 Philipp Schäfer"`).
  - Disclaimer (`https://github.com/theOehrly/Fast-F1/blob/master/README.md`):
    > "FastF1 and this website are unofficial and are not associated in any way with the Formula 1 companies. F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks are trade marks of Formula One Licensing B.V."
- **Public-repo snapshot redistribution:** **Not clearly permitted.** FastF1's MIT license governs only the Python client library, not the underlying telemetry/timing streams it fetches directly from Formula 1's live-timing CDN (`livetiming.formula1.com`) and Jolpica-F1. Unlike OpenF1 and Jolpica-F1, FastF1 does not apply a CC data license to its timing feeds, and bulk redistribution of scraped F1 live-timing dumps conflicts with F1 Digital Media's terms of use. In addition, FastF1 requires a Python + Pandas runtime, whereas `receipts` is a TypeScript/pnpm monorepo.
- **Coverage & Quality:** Covers 2018+ timing, 200 Hz car telemetry, tyres, weather, track status, and FIA messages—ideal for private local analysis, unsuitable for committing a static public-repo snapshot.

## Summary Matrix

| Criterion                | OpenF1                                | Jolpica-F1                               | FastF1                                  |
| :----------------------- | :------------------------------------ | :--------------------------------------- | :-------------------------------------- |
| **Data license**         | CC BY-NC-SA 4.0                       | CC BY-NC-SA 4.0 (code: Apache-2.0)       | None on timing data (code: MIT)         |
| **Public NC snapshot**   | Yes (with attribution + CC BY-NC-SA)  | Yes (with attribution + CC BY-NC-SA)     | No (unofficial scraper of F1 CDN feeds) |
| **Seasons covered**      | 2023–2025+                            | 1950–2025+                               | 2018–2025+                              |
| **Lap & sector times**   | Yes (lap + S1/S2/S3)                  | Yes (lap only, no sectors)               | Yes                                     |
| **Tyre compounds/stint** | Yes (`/v1/stints`)                    | No                                       | Yes                                     |
| **Weather (dry/wet)**    | Yes (`/v1/weather`)                   | No                                       | Yes                                     |
| **Safety car / flags**   | Yes (`/v1/race_control`)              | No                                       | Yes                                     |
| **Pit stops & results**  | Yes (`/v1/pit`, `/v1/session_result`) | Yes (`pitstops`, `results`, `standings`) | Yes                                     |

## Decision

Choose **OpenF1 (`https://api.openf1.org/v1`)** as the sole primary data source for the cleaned 2023–2025 Formula 1 snapshot in `data/f1/`.

To respect OpenF1's license and upstream trademark boundaries strictly:

1. **Dual-license separation:** Application source code (`packages/`, `apps/`, `scripts/`) remains **MIT** (`LICENSE`), while the static dataset under `data/f1/` is explicitly distributed for non-commercial use only under **CC BY-NC-SA 4.0**, with clear attribution to OpenF1 (`https://openf1.org`), a link to `https://creativecommons.org/licenses/by-nc-sa/4.0/`, and documentation of all cleaning/filtering modifications in `data/f1/README.md`.
2. **Factual telemetry & timing only — zero branded assets:** Strip `headshot_url`, `team_colour`, and any broadcast/trademarked visual assets during normalization. Never store team logos, official F1 fonts, or proprietary imagery.
3. **Polite rate-limited fetcher:** `scripts/f1/fetch.ts` caches raw JSON responses locally (gitignored) and respects OpenF1's 3 req/s & 30 req/min free-tier limits with retry/backoff (`Retry-After` / HTTP 429 handling).

## Consequences

- Three full seasons (2023–2025, 70 held Grand Prix weekends plus Sprints) give enough lap/stint/pit/weather/points observations to mine real analytical traps (`SIMPSON_PARADOX`, mean-of-means, unequal windows, and verifiable scalar base facts) without scraping unofficial live endpoints directly via Python.
- If a future feature ever requires pre-2023 championship history, **Jolpica-F1** (also CC BY-NC-SA 4.0) can be added for results/points/standings without changing the license posture.
- Keeping `receipts` explicitly non-commercial (portfolio demo & educational analytical verification tool) is mandatory while redistributing `data/f1/` under CC BY-NC-SA 4.0.
