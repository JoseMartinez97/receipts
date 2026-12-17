import { expect, test } from "@playwright/test";

test.describe("receipts browser path (local DuckDB-WASM)", () => {
  test("loads local DuckDB-WASM without CDN calls, detects DE Simpson's paradox, and supports live edits + inspector + URL restore", async ({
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

    // 1. Local DuckDB-WASM boots and loads all 25,525 Socarrat & Co. rows
    const statusPill = page.getByTestId("engine-status");
    await expect(statusPill).toContainText("25,525 rows · local WASM", { timeout: 20_000 });

    // Zero CDN / external network calls and zero CSP violations
    expect(externalRequests).toEqual([]);
    expect(cspErrors).toEqual([]);
    expect(wasmContentType).toBe("application/wasm");

    // 2. Default DE checkout conversion drop renders with real pinned DuckDB values (~28.6%, -26.0%)
    await expect(page.getByTestId("primary-kpi")).toHaveText("28.6%");
    await expect(page.getByTestId("primary-delta")).toContainText("-26.0%");

    // 3. Layer-2 Simpson's paradox warning appears automatically on DE thermal receipt
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");
    await expect(page.getByTestId("receipt-number")).toHaveText(/#[0-9A-F]{8}/);
    await expect(page.getByText(/SIMPSON_PARADOX/).first()).toBeVisible();

    // 4. Click "Break down by device →" and verify both desktop & mobile improved while aggregate fell
    await page.getByRole("button", { name: /Break down by device/ }).click();
    await expect(page.getByRole("cell", { name: "desktop" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "mobile" })).toBeVisible();
    await expect(page).toHaveURL(/groupBy=device/);

    // 5. Inspector tabs: SQL, AST, and Source Rows
    await expect(page.getByTestId("inspector-sql")).toContainText("FROM checkout_sessions");
    await expect(page.getByTestId("inspector-sql")).toContainText("market = 'DE'");

    await page.getByRole("tab", { name: "AST" }).click();
    await expect(page.getByTestId("inspector-ast")).toContainText(
      '"metric": "checkout_conversion"',
    );

    await page.getByRole("tab", { name: /Source Rows/ }).click();
    await expect(page.getByTestId("inspector-source-rows").locator("tbody tr")).toHaveCount(25);

    // 6. Toggle Compact Mode and verify surface attribute + URL param
    await page.getByRole("button", { name: "Compact" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-surface", "compact");
    await expect(page).toHaveURL(/surface=compact/);

    // 7. Shareable URL restores exact state on fresh reload
    const sharedUrl = page.url();
    await page.goto(sharedUrl);
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });
    await expect(page.locator("html")).toHaveAttribute("data-surface", "compact");
    await expect(page.getByRole("cell", { name: "desktop" })).toBeVisible();

    // 8. Natural-language query updates AST & results
    const nlInput = page.getByLabel("Ask a question about Socarrat & Co. checkout data");
    await nlInput.fill("Revenue by product line");
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByRole("cell", { name: "Burner Kit" })).toBeVisible();
    await expect(page).toHaveURL(/metric=revenue_eur/);
  });

  test("keeps primary KPI above the fold at 800x600, wraps SQL without horizontal scroll, and clears q when editing sentence", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto("/");

    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });

    // Primary KPI AND receipt stamp must be visible at 800x600 without scrolling
    const kpiBox = await page.getByTestId("primary-kpi").boundingBox();
    expect(kpiBox).not.toBeNull();
    expect((kpiBox?.y ?? 9999) + (kpiBox?.height ?? 0)).toBeLessThanOrEqual(600);

    const stampBox = await page.getByTestId("receipt-stamp").boundingBox();
    expect(stampBox).not.toBeNull();
    expect((stampBox?.y ?? 9999) + (stampBox?.height ?? 0)).toBeLessThanOrEqual(600);

    // Switching to avg_of_ratios stamps REJECTED and strikes through the claimed value
    await page.getByLabel("Aggregation method").selectOption("avg_of_ratios");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByTestId("primary-kpi")).toHaveClass(/receipt-value--rejected/);
    await page.getByLabel("Aggregation method").selectOption("ratio_of_sums");

    // Inspector SQL wraps cleanly with no horizontal overflow
    const sqlHasOverflow = await page
      .getByTestId("inspector-sql")
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(sqlHasOverflow).toBe(false);

    // Editing the query sentence clears `q` from the URL and clears the NL input
    await page.getByLabel("Market").selectOption("ES");
    await expect(page).not.toHaveURL(/[?&]q=/);
    await expect(page.getByLabel("Ask a question about Socarrat & Co. checkout data")).toHaveValue(
      "",
    );

    // Unrecognized NL input displays notice and does not render global conversion
    const nlInput = page.getByLabel("Ask a question about Socarrat & Co. checkout data");
    await nlInput.fill("bananas");
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByTestId("nl-unrecognized")).toBeVisible();
    await expect(page.getByTestId("primary-kpi")).toHaveCount(0);
  });

  test("Tear & Pin via P shortcut persists across reload and removes cleanly", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");

    // Pressing P inside an input must NOT pin
    const nlInput = page.getByLabel("Ask a question about Socarrat & Co. checkout data");
    await nlInput.focus();
    await page.keyboard.press("p");
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(0);

    // Blur input and press P -> pins active receipt
    await nlInput.blur();
    await page.keyboard.press("p");
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    // Reload preserves pinned receipt from localStorage
    await page.reload();
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    // Clicking Remove deletes it
    await page
      .getByTestId("pinned-receipt")
      .first()
      .getByRole("button", { name: /Remove/ })
      .click();
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(0);
  });

  test("Liar Mode cycles through all 4 analytical traps with expected stamps and reveal", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });

    await page.getByTestId("liar-mode-toggle").click();
    await expect(page.getByTestId("liar-panel")).toBeVisible();

    // Trap 1: avg_of_ratios -> REJECTED with struck-through value distinct from Correct value
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 1/4");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByText("AVG_OF_RATIOS").first()).toBeVisible();
    const struckText = await page.getByTestId("primary-kpi").textContent();
    const correctedText = await page.getByTestId("receipt-corrected-value").textContent();
    expect(correctedText).toContain("Correct:");
    expect(correctedText).not.toContain(struckText ?? "__");
    await page.getByTestId("reveal-trick-btn").click();
    await expect(page.getByTestId("liar-explanation")).toBeVisible();

    // Trap 2: Simpson's paradox + false causal prose -> REJECTED (L3 CONTRADICTED_CAUSAL_PROSE)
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

    // Trap 4: Ungrounded prose number -> REJECTED, value NOT struck through, ungrounded token marked
    await page.getByTestId("next-lie-btn").click();
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 4/4");
    await expect(page.getByTestId("receipt-stamp")).toContainText("REJECTED");
    await expect(page.getByText("UNGROUNDED_PROSE_NUMBER").first()).toBeVisible();
    await expect(page.getByTestId("primary-kpi")).not.toHaveClass(/receipt-value--rejected/);
    await expect(page.getByTestId("receipt-ungrounded-token")).toContainText("64%");
  });
});
