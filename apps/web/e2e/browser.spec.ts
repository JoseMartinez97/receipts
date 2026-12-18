import { expect, test } from "@playwright/test";

const ENGINE_READY_TEXT = "66,484 clean laps · local WASM";
const NL_INPUT_LABEL = "Ask a question about 2023–2025 F1 telemetry and results";

test.describe("receipts F1 browser path (local DuckDB-WASM)", () => {
  test("opens on Daily 5-Round Game with zero external calls, plays all 5 rounds, and opens SQL inspector on demand", async ({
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

    // 1. Local DuckDB-WASM boots and opens directly on the Daily 5-Round Game with clear onboarding
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });
    await expect(page.getByRole("heading", { name: "Spot the F1 Stat Lie" })).toBeVisible();
    await expect(page.getByTestId("daily-panel")).toBeVisible();
    // Inspector starts hidden by default to keep first-run focus clean
    await expect(page.getByTestId("inspector-sql")).toHaveCount(0);

    expect(externalRequests).toEqual([]);
    expect(cspErrors).toEqual([]);
    expect(wasmContentType).toBe("application/wasm");

    // 2. Play all 5 rounds; answering reveals the F1 Telemetry Verdict Monitor + Visualizer
    for (let round = 1; round <= 5; round++) {
      await expect(page.getByTestId("daily-score-stats")).toContainText(`Round ${round} of 5`);
      await expect(page.getByTestId("daily-analyst-quote")).toBeVisible();
      await page.getByTestId("verdict-verified").click();
      await expect(page.getByTestId("daily-round-feedback")).toBeVisible();
      await expect(page.getByTestId("receipt-card")).toBeVisible();
      await expect(page.getByTestId("telemetry-visualizer")).toBeVisible();
      if (round < 5) {
        await page.getByTestId("daily-next-btn").click();
      }
    }

    await expect(page.getByTestId("daily-scorecard")).toBeVisible();
    await page.getByTestId("daily-bonus-btn").click();
    await expect(page.getByTestId("daily-header-label")).toContainText("Bonus Audit Slate #1");

    // 3. On-demand SQL Inspector opens cleanly and shows SQL, AST, and Source Rows
    await page.getByTestId("toggle-inspector-btn").click();
    await expect(page.getByTestId("inspector-sql")).toBeVisible();
    await page.getByRole("tab", { name: "AST" }).click();
    await expect(page.getByTestId("inspector-ast")).toContainText('"metric"');
    await page.getByRole("tab", { name: /Source Rows/ }).click();
    await expect(page.getByTestId("inspector-source-rows")).toBeVisible();
  });

  test("Explore Data tab audits LAW vs TSU Simpson's paradox, breaks down by compound, and restores shared URL", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    await page.getByTestId("mode-explorer-btn").click();

    // 1. Default 2023 Dutch GP LAW vs TSU renders live DuckDB values + Simpson Reversal Visualizer
    await expect(page.getByTestId("primary-kpi")).toHaveText("80.266s");
    await expect(page.getByTestId("primary-delta")).toContainText("+0.126s");
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");
    await expect(page.getByTestId("receipt-number")).toHaveText(/#[0-9A-F]{8}/);
    await expect(page.getByTestId("telemetry-visualizer")).toContainText("MIX REVERSAL");

    // 2. Click "Break down by compound →" and verify INTERMEDIATE and SOFT rows
    await page.getByRole("button", { name: /Break down by compound/ }).click();
    await expect(page.getByRole("cell", { name: "INTERMEDIATE" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "SOFT" })).toBeVisible();
    await expect(page).toHaveURL(/groupBy=compound/);

    // 3. Shared URL restores Explore Data directly on reload
    const sharedUrl = page.url();
    await page.goto(sharedUrl);
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });
    await expect(page.getByRole("cell", { name: "INTERMEDIATE" })).toBeVisible();

    // 4. Natural-language F1 query updates AST & results
    const nlInput = page.getByLabel(NL_INPUT_LABEL);
    await nlInput.fill("Pit stop duration by team in 2025");
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByRole("cell", { name: "McLaren" })).toBeVisible();
    await expect(page).toHaveURL(/metric=avg_pit_lane_time/);
  });

  test("Explore Data customize filters triggers REJECTED verdict and wraps SQL without horizontal overflow", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    await page.getByTestId("mode-explorer-btn").click();
    await expect(page.getByTestId("primary-kpi")).toHaveText("80.266s");

    // Expand Customize filters and switch to avg_of_race_means
    await page.getByTestId("toggle-filters-btn").click();
    await page.getByLabel("Race or round range").selectOption("FULL");
    await page.getByLabel("Aggregation method").selectOption("avg_of_race_means");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByTestId("primary-kpi")).toHaveClass(/receipt-value--rejected/);

    // Open Inspector and confirm SQL wraps cleanly with no horizontal overflow
    await page.getByTestId("toggle-inspector-btn").click();
    const sqlHasOverflow = await page
      .getByTestId("inspector-sql")
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(sqlHasOverflow).toBe(false);
  });

  test("Pin evidence via P shortcut persists across reload and removes cleanly", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    await page.getByTestId("mode-explorer-btn").click();
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");

    await page.locator("body").click({ position: { x: 4, y: 4 } });
    await page.keyboard.press("p");

    await expect(page.getByTestId("pinned-board")).toBeVisible();
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    await page.reload();
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    await page
      .getByTestId("pinned-receipt")
      .first()
      .getByRole("button", { name: /Remove/ })
      .click();
    await expect(page.getByTestId("pinned-board")).toHaveCount(0);
  });
});
