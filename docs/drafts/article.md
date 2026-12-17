# I made my AI analyst print receipts

Ask an LLM why checkout conversion dropped in Germany last month, and it will answer in two seconds with a clean paragraph, three percentages, and a plausible cause. The problem is not that the prose is bad. The problem is that you have no way to tell whether those numbers came from your database, from a subtly broken query, or from the model's imagination.

<!-- TODO(José María): insert 1 short paragraph about a real moment from your work in multi-market eCommerce or analytics where a plausible-looking metric turned out to be misleading or hard to audit -->

Most AI analytics demos treat that as a prompting problem: add a system prompt saying "never make up numbers," stream markdown into a chat bubble, and hope for the best. I wanted to build the opposite: an interface where **the model never gets the last word on a number**, and every analytical claim has to print a receipt backed by deterministic SQL before it is stamped `VERIFIED` or `REJECTED`.

That project is [`receipts`](https://github.com/kaizen-josemaria/receipts). To keep the demo self-contained and reproducible, it runs on **Socarrat & Co.** — a fictional Valencian shop selling paella pans across 10 European markets — generated from a fixed Mulberry32 seed (`25,525` checkout sessions, zero backend, zero API keys).

---

## Why checking the final number is not enough

When you first try to audit an AI analyst, the obvious idea is: _take the SQL the model generated, run it, and check if the returned number matches what the model said._

That catches outright arithmetic hallucinations, and misses almost everything interesting. In real analytics work, LLMs fail in four distinct ways:

1. **Wrong value:** the query returns `-26.0%`, and the model writes `-42.0%`.
2. **Wrong method that reproduces its own wrong number:** the model averages daily conversion rates (`AVG(daily_rate)`) instead of dividing total orders by total sessions (`SUM(orders) / COUNT(*)`). Re-running the model's own SQL reproduces `29.1%` perfectly — even though the true rate is `28.6%`.
3. **Invalid comparison windows or phantom segments:** comparing 30 days against 14 days, overlapping baseline and current windows, or filtering on a market (`CH`) that does not exist in the table.
4. **Right number, dishonest sentence:** the headline `28.6%` matches the database, while the sentence adds _"mostly because 64% of shoppers abandoned at payment"_ (a number that never came from the query) or blames desktop and mobile conversion when both actually went up.

Free text cannot be audited reliably. So `receipts` starts with a contract: an analyst cannot emit free prose. It must emit a **`StructuredClaim`** validated with Zod:

- `ast`: a typed `QueryAST` (discriminated union on `metric`, so nonsensical combinations like `sessions` + `ratio_of_sums` cannot even be expressed),
- `claimedValue` and `unit` (`ratio`, `relative_delta`, `absolute_delta`, `eur`, or `count`),
- `prose`: the exact sentence to print on the receipt.

---

## Three deterministic layers

`verifyClaim(claim, executor)` runs three independent checks before stamping a receipt:

- **Layer 1 — Execution:** compiles the `QueryAST` to DuckDB SQL using whitelisted column identifiers and escaped literals only, executes it against `checkout_sessions`, and compares `claimedValue` against the actual result within a per-unit tolerance (`0.05 pp` for ratios, `€0.01` for currency, `±0` for counts).
- **Layer 2 — Methodology:** lints the AST itself (`AVG_OF_RATIOS`, `INCOMPARABLE_WINDOWS`, `OVERLAPPING_WINDOWS`, `PHANTOM_SEGMENT`). When the windows are valid and the claim is a scalar ratio comparison, it also runs one breakdown query per unfiltered dimension (`device`, `market`, `product_line`) to detect **Simpson's paradox**.
- **Layer 3 — Prose grounding & causal checks:** parses every number and ISO date in `claim.prose`. Every number must match the verified value, a comparison endpoint (`baseline_value` or `current_value`), or a window length at the precision written; every date must be a window boundary. When Layer 2 found Simpson's paradox, Layer 3 also inspects clauses that explicitly name segments from that dimension (`desktop`, `mobile`, market names, product lines) alongside direction verbs (`fell`, `got worse`, `declined` vs. `rose`, `improved`, `grew`). If the prose claims a segment worsened when its actual delta was positive, Layer 3 rejects it with `CONTRADICTED_CAUSAL_PROSE`.

Any `error` stamps the receipt **`REJECTED`**. A standalone Simpson's paradox warning without a false causal explanation stamps **`VERIFIED WITH CAVEATS`** — because the aggregate drop is real, and the honest job of the UI is to attach the mix-shift caveat rather than call a true number false.

One subtle UI bug showed up during review: on a rejected `AVG_OF_RATIOS` receipt, showing `Actual: 29.1%` next to `~~29.1%~~` echoed the same wrong number. Now, when a fixable L1 or L2 error occurs (`AVG_OF_RATIOS`, `INCOMPARABLE_WINDOWS`, `VALUE_MISMATCH`), the verifier also computes `correctedValue` and `correctedSql` by fixing the AST (`ratio_of_sums`, or an immediately preceding equal-length comparison window). On L1/L2 rejections, the receipt strikes through the bad headline and prints `Correct: 28.6%`. On L3-only rejections, the headline stays unstruck and the invented number is struck through inline inside the prose (`64% [ungrounded]`).

---

## The four traps in Liar Mode

To make the verification layers tangible in 30 seconds, the app includes **Liar Mode**: four deterministic fixtures built against the live Socarrat & Co. dataset. Each trap passes Layer-1 arithmetic so only the intended layer catches it, and all four end in `REJECTED`:

1. **Average of daily ratios (`AVG_OF_RATIOS`):** Weekend traffic in Socarrat & Co. spikes with slightly lower conversion. Averaging daily rates weights quiet weekdays and busy weekends equally, producing **`29.1%`** instead of the true **`28.6%`**. Layer 2 rejects it and prints `Correct: 28.6%`.
2. **Simpson's paradox + false causal claim (`SIMPSON_PARADOX` + `CONTRADICTED_CAUSAL_PROSE`):** In Germany (`DE`), aggregate checkout conversion genuinely fell from **`38.7%` to `28.6%` (`−26.0%`)** over 30 days. Yet desktop conversion _rose_ and mobile conversion _rose_ — mobile traffic share surged from **`26%` to `75%`**, pulling the blended average down. The liar analyst writes _"fell 26.0% because desktop and mobile both got worse."_ Layer 2 flags the paradox; Layer 3 rejects the false causal clause.
3. **Incomparable windows (`INCOMPARABLE_WINDOWS`):** Comparing a 30-day window (`2026-01-31..2026-03-01`) against a 14-day window (`2026-01-17..2026-01-30`) produces **`−26.3%`** instead of the matched 30d-vs-30d **`−26.0%`**. Layer 2 catches the unequal duration and skips Simpson until the windows are valid.
4. **Invented prose figure (`UNGROUNDED_PROSE_NUMBER`):** The analyst reports the true **`28.6%`** rate and slips in _"mostly because 64% of shoppers abandoned at payment."_ Layer 3 catches `"64"` and marks it inline without striking through the valid `28.6%`.

---

## Technical choices that paid off

- **Direct `AsyncDuckDB` + local EH-only WASM:** The first draft wrapped DuckDB inside a custom worker that fetched bundles from jsDelivr, and `read_json_auto` quietly fetched a remote JSON extension from `extensions.duckdb.org`. Switching to direct `AsyncDuckDB` with Vite `?url` imports and built-in `read_csv` eliminated every external network call (enforced in Playwright E2E). Shipping only `duckdb-eh.wasm` — which passes all E2E tests in Chromium, Firefox, and WebKit — cut `apps/web/dist` from **72 MB to 34 MB**.
- **One schema, two runtimes:** Node (`createNodeDuckDbSession`) and the browser (`createBrowserDuckDbSession`) execute the exact same CSV loader and typed schema (`event_date DATE`), and share `AstExecutor`. Every query runs in **~2–4 ms** median on 25,525 rows in Node (`pnpm bench`), and the production mobile build scores **100 Accessibility / 100 Best Practices / 100 Performance** in Lighthouse CI (`LCP 0.9 s`, `TBT 0 ms`).
- **Evals as a CI gate:** `pnpm eval` runs 12 structured claims (4 honest, 4 traps, 4 cross-market/metric variants including `PHANTOM_SEGMENT` and `OVERLAPPING_WINDOWS`) against DuckDB-WASM on every PR and exits non-zero on any regression.
- **Craft without sacrificing utility:** Receipts have a deterministic 8-hex SHA-256 ID, a `P` Tear & Pin shortcut with Zod-validated `localStorage` persistence, a `Compact` table toggle for dense views, full keyboard navigation, `prefers-reduced-motion` support, and zero `serious`/`critical` axe-core WCAG 2.1 AA violations.

---

## What `receipts` does not do

Being explicit about scope matters as much as the features that ship:

- **No live LLM call yet.** Natural-language input uses a deterministic English parser, and Liar Mode uses deterministic fixtures. Plugging in a real structured-output LLM adapter is the next step, and it drops straight into `verifyClaim()` without changing a line of the verifier.
- **Scalar claims only.** Grouped breakdowns render as tables rather than receipts; in a multi-claim LLM report, each row of a breakdown becomes its own scalar receipt.
- **Conservative Layer-3 prose rules.** Layer 3 rejects any ungrounded number — even harmless ones like _"top 3 markets"_ — and only flags `CONTRADICTED_CAUSAL_PROSE` when a segment name and a direction verb appear in the same clause. Explicit false positives are easier to loosen later than silent false negatives.

<!-- TODO(José María): add 2–3 closing sentences linking back to your own work and inviting readers to try the live demo or inspect the repo -->
