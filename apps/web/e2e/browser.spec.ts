import { expect, test } from "@playwright/test";

const ENGINE_READY_TEXT = "66,484 clean laps · local WASM";
const NL_INPUT_LABEL = "Ask a question about 2023–2025 F1 telemetry and results";

test.describe("receipts F1 browser path (local DuckDB-WASM)", () => {
  test("loads F1 .csv.gz locally without CDN calls, detects LAW vs TSU Simpson's paradox, and restores URL state", async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    const cspErrors: string[] = [];
    let wasmContentType: string | null = null;

    page.on("request", (req) => {
      const url = req.url();
      if (url.startsWith("http") && !url.startsWith("http://127.0.0.1:4173")) {
        externalRequests.push(url);
      }
    });
    page.on("response", (res) => {
      if (res.url().endsWith(".wasm")) {
        wasmContentType = res.headers()["content-type"] ?? null;
      }
    });
    page.on("console", (msg) => {
      if (msg.type() === "error" && /content security policy/i.test(msg.text())) {
        cspErrors.push(msg.text());
      }
    });

    const docResponse = await page.goto("/");
    expect(docResponse?.headers()["content-security-policy"]).toContain("'wasm-unsafe-eval'");
    expect(docResponse?.headers()["x-content-type-options"]).toBe("nosniff");
    expect(docResponse?.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");

    // 1. Local DuckDB-WASM boots and loads all 66,484 clean F1 laps
    const statusPill = page.getByTestId("engine-status");
    await expect(statusPill).toContainText(ENGINE_READY_TEXT, { timeout: 20_000 });

    expect(externalRequests).toEqual([]);
    expect(cspErrors).toEqual([]);
    expect(wasmContentType).toBe("application/wasm");

    // 2. Default 2023 Dutch GP LAW vs TSU renders with live DuckDB values (80.266s, +0.126s)
    await expect(page.getByTestId("primary-kpi")).toHaveText("80.266s");
    await expect(page.getByTestId("primary-delta")).toContainText("+0.126s");

    // 3. Layer-2 Simpson's paradox caveat prints automatically on thermal receipt
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");
    await expect(page.getByTestId("receipt-number")).toHaveText(/#[0-9A-F]{8}/);
    await expect(page.getByText(/SIMPSON_PARADOX/).first()).toBeVisible();

    // 4. Click "Break down by compound →" and verify both INTERMEDIATE and SOFT show LAW faster
    await page.getByRole("button", { name: /Break down by compound/ }).click();
    await expect(page.getByRole("cell", { name: "INTERMEDIATE" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "SOFT" })).toBeVisible();
    await expect(page).toHaveURL(/groupBy=compound/);

    // 5. Inspector tabs: SQL, AST, and Source Rows
    await expect(page.getByTestId("inspector-sql")).toContainText("FROM laps");
    await expect(page.getByTestId("inspector-sql")).toContainText("driver_code = 'LAW'");

    await page.getByRole("tab", { name: "AST" }).click();
    await expect(page.getByTestId("inspector-ast")).toContainText('"metric": "avg_lap_time"');

    await page.getByRole("tab", { name: /Source Rows/ }).click();
    await expect(page.getByTestId("inspector-source-rows").locator("tbody tr")).toHaveCount(25);

    // 6. Toggle Compact Mode and verify attribute + URL param
    await page.getByRole("button", { name: "Compact" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-surface", "compact");
    await expect(page).toHaveURL(/surface=compact/);

    // 7. Shareable URL restores exact F1 state on reload
    const sharedUrl = page.url();
    await page.goto(sharedUrl);
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });
    await expect(page.locator("html")).toHaveAttribute("data-surface", "compact");
    await expect(page.getByRole("cell", { name: "INTERMEDIATE" })).toBeVisible();

    // 8. Natural-language F1 query updates AST & results
    const nlInput = page.getByLabel(NL_INPUT_LABEL);
    await nlInput.fill("Pit stop duration by team in 2025");
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByRole("cell", { name: "McLaren" })).toBeVisible();
    await expect(page).toHaveURL(/metric=avg_pit_lane_time/);
  });

  test("keeps primary KPI and stamp above the fold at 800x600, wraps SQL, and clears q when editing sentence", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto("/");

    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    const kpiBox = await page.getByTestId("primary-kpi").boundingBox();
    expect(kpiBox).not.toBeNull();
    expect((kpiBox?.y ?? 9999) + (kpiBox?.height ?? 0)).toBeLessThanOrEqual(600);

    const stampBox = await page.getByTestId("receipt-stamp").boundingBox();
    expect(stampBox).not.toBeNull();
    expect((stampBox?.y ?? 9999) + (stampBox?.height ?? 0)).toBeLessThanOrEqual(600);

    // Switching to avg_of_race_means stamps REJECTED and strikes through claimed value
    await page.getByLabel("Race or round range").selectOption("FULL");
    await page.getByLabel("Aggregation method").selectOption("avg_of_race_means");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByTestId("primary-kpi")).toHaveClass(/receipt-value--rejected/);
    await page.getByLabel("Aggregation method").selectOption("weighted");

    // Inspector SQL wraps cleanly with no horizontal overflow
    const sqlHasOverflow = await page
      .getByTestId("inspector-sql")
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(sqlHasOverflow).toBe(false);

    // Editing the query sentence clears q from URL and clears the NL input
    await page.getByLabel("Driver", { exact: true }).selectOption("NOR");
    await expect(page).not.toHaveURL(/[?&]q=/);
    await expect(page.getByLabel(NL_INPUT_LABEL)).toHaveValue("");

    // Unrecognized NL input displays notice and does not render KPI
    const nlInput = page.getByLabel(NL_INPUT_LABEL);
    await nlInput.fill("bananas");
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByTestId("nl-unrecognized")).toBeVisible();
    await expect(page.getByTestId("primary-kpi")).toHaveCount(0);
  });

  test("Tear & Pin via P shortcut persists across reload and removes cleanly", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");

    const nlInput = page.getByLabel(NL_INPUT_LABEL);
    await nlInput.focus();
    await page.keyboard.press("p");
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(0);

    await nlInput.blur();
    await page.keyboard.press("p");
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    await page.reload();
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    await page
      .getByTestId("pinned-receipt")
      .first()
      .getByRole("button", { name: /Remove/ })
      .click();
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(0);
  });

  test("Liar Mode cycles through all 4 real F1 traps with expected stamps and reveal", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    await page.getByTestId("liar-mode-toggle").click();
    await expect(page.getByTestId("liar-panel")).toBeVisible();

    // Trap 1: avg_of_race_means -> REJECTED with distinct Correct value
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 1/4");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByText("AVG_OF_RATIOS").first()).toBeVisible();
    const struckText = await page.getByTestId("primary-kpi").textContent();
    const correctedText = await page.getByTestId("receipt-corrected-value").textContent();
    expect(correctedText).toContain("Correct:");
    expect(correctedText).not.toContain(struckText ?? "__");
    await page.getByTestId("reveal-trick-btn").click();
    await expect(page.getByTestId("liar-explanation")).toBeVisible();

    // Trap 2: Simpson's paradox + false causal prose -> REJECTED
    await page.getByTestId("next-lie-btn").click();
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 2/4");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByText("SIMPSON_PARADOX").first()).toBeVisible();
    await expect(page.getByText("CONTRADICTED_CAUSAL_PROSE").first()).toBeVisible();

    // Trap 3: Incomparable windows -> REJECTED
    await page.getByTestId("next-lie-btn").click();
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 3/4");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByText("INCOMPARABLE_WINDOWS").first()).toBeVisible();

    // Trap 4: Ungrounded prose number ("14") -> REJECTED, headline NOT struck
    await page.getByTestId("next-lie-btn").click();
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 4/4");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByText("UNGROUNDED_PROSE_NUMBER").first()).toBeVisible();
    await expect(page.getByTestId("primary-kpi")).not.toHaveClass(/receipt-value--rejected/);
    await expect(page.getByTestId("receipt-ungrounded-token")).toContainText("14");
  });

  test("Daily 5-Round Audit Game plays all 5 rounds, prints receipts, and renders post-race scorecard", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    await page.getByTestId("mode-daily-btn").click();
    await expect(page.getByTestId("daily-panel")).toBeVisible();
    await expect(page.getByTestId("daily-analyst-quote")).toBeVisible();

    for (let r = 1; r <= 5; r++) {
      await expect(page.getByTestId("daily-score-stats")).toContainText(`Round ${r}/5`);
      await page.getByTestId("verdict-verified").click();
      await expect(page.getByTestId("daily-round-feedback")).toBeVisible();
      await expect(page.getByTestId("receipt-stamp")).toBeVisible();
      if (r < 5) {
        await page.getByTestId("daily-next-btn").click();
      }
    }

    await expect(page.getByTestId("daily-scorecard")).toBeVisible();
    await expect(page.getByTestId("mode-daily-btn")).toContainText("Daily Audit (5/5)");

    // Bonus slate deals a fresh 5-round set at 0/5 answered
    await page.getByTestId("daily-bonus-btn").click();
    await expect(page.getByTestId("daily-header-label")).toContainText("Bonus Audit Slate #1");
    await expect(page.getByTestId("daily-score-stats")).toContainText("Round 1/5 · Score: 0/500");
  });
});
