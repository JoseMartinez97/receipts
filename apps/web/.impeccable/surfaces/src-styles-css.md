---

version: 1
slug: "src-styles-css"
primary_target: "src/styles.css"
related_targets: ["src/App.tsx","src/components/Receipt.tsx"]
---

# Surface Brief — receipts F1 Telemetry Audit & Daily Game

- **Mode:** Operate (interactive F1 telemetry audit console, 5-round Daily Audit game, and Liar Mode)
- **Primary audience:** Engineering Managers, Product/Design Engineers, recruiters, and F1 fans on desktop (1280×800, 800×600) and mobile (375×812).
- **Constraints:** Zero external runtime network calls (`connect-src 'self'`, `font-src 'self'`), self-hosted `Titillium Web` + `JetBrains Mono`, zero official F1/team trademarks/logos, WCAG 2.1 AA contrast (≥4.5:1 text, ≥3:1 UI boundaries), `prefers-reduced-motion: reduce` respected.

## Direction contract

- **THESIS:** An F1 pit-wall telemetry console inspired by Formula 1 broadcast graphics (`formula1.com`), refusing generic beige SaaS cards and neon-glow cockpit clichés by pairing a deep carbon-slate telemetry desk and racing-red timing accents with a physical white thermal receipt that pops off the dark console as auditable evidence.
- **OWN-WORLD:** Deep tarmac carbon ground (`#0E1015`), pit-wall panel graphite (`#151821`), elevated slate (`#1D212E`), crisp silver-white ink (`#F4F6FA`), Formula racing red (`#E10600` structural / `#FF4D4F` dark-surface error ink), sector-purple accent (`#A855F7`), F1 flag semantics (green/amber/red with symbols), tyre compound rings (`SOFT`/`MEDIUM`/`HARD`/`INTER`/`WET`), self-hosted `Titillium Web` + `JetBrains Mono`, and a high-contrast light-paper thermal receipt (`#FAFBFD`) with serrated perforation and 3-sector verification strip (`S1 · L1`, `S2 · L2`, `S3 · L3`).
- **STORY:** Within 3 seconds the visitor sees live DuckDB-WASM telemetry (`66,484 clean laps`), audits Lawson vs Tsunoda at Zandvoort 2023 on a printed thermal receipt with a 3-sector timing bar (`S1 PASS`, `S2 SIMPSON`, `S3 PASS`), inspects the exact compiled SQL/AST alongside it, tears & pins evidence (`P`), or jumps into the 5-round Daily Audit game and Liar Mode.
- **FIRST VIEWPORT:** Sticky dark tarmac topbar with a 3px racing-red speed bar, brand mark, live WASM lap counter pill, segmented mode switcher (`Explorer`, `Daily Audit (0/5)`, `Liar Mode`), density toggle, and Inspector/Share actions. Two-column main workspace: left column holds the NL telemetry prompt + editable query sentence + crisp white thermal receipt with 3-sector bar and `VERIFIED WITH CAVEATS` stamp above the fold at 800×600; right column holds the sticky dark SQL/AST/Source Rows inspector.
- **FORM:** Night-Race Pit-Wall Console fused with `formula1.com` broadcast precision (`seed:adae140fffaa9c41`; user pin: "https://www.formula1.com/es-ES fijate en la web de la F1 y lo combinamos con nuestra skill de diseño para aportar animaciones y efectos wow").
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
