import { expect, test } from "@playwright/test";

const ENGINE_READY_TEXT = "66,484 clean laps · local WASM";

test.describe("mobile viewport (375x812)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("loads Daily Game with zero horizontal scroll, 44x44 buttons, on-demand SQL inspector, and usable Explore Data tab", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });
    await expect(page.getByTestId("daily-panel")).toBeVisible();

    const hasHorizontalScroll = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalScroll).toBe(false);

    // Answer round 1 and verify telemetry monitor renders full-width with zero overflow
    await page.getByTestId("verdict-verified").click();
    await expect(page.getByTestId("daily-round-feedback")).toBeVisible();
    const monitorBox = await page.getByTestId("receipt-card").boundingBox();
    expect(monitorBox).not.toBeNull();
    expect(monitorBox?.width ?? 0).toBeGreaterThanOrEqual(330);

    // SQL Inspector starts closed and toggles cleanly
    await expect(page.getByTestId("inspector-sql")).toHaveCount(0);
    await page.getByTestId("toggle-inspector-btn").click();
    await expect(page.getByTestId("inspector-sql")).toBeVisible();

    // All visible buttons meet >= 44x44 mobile tap target
    const tooSmallButtons = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      return buttons
        .filter((b) => {
          const rect = b.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && (rect.width < 44 || rect.height < 44);
        })
        .map((b) => ({
          text: b.textContent?.trim(),
          w: Math.round(b.getBoundingClientRect().width),
          h: Math.round(b.getBoundingClientRect().height),
        }));
    });
    expect(tooSmallButtons).toEqual([]);

    // Switch to Explore Data and verify zero overflow
    await page.getByTestId("mode-explorer-btn").click();
    await expect(page.getByTestId("primary-kpi")).toHaveText("80.266s");
    const explorerOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(explorerOverflow).toBe(false);
  });
});
