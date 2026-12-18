import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const ENGINE_READY_TEXT = "66,484 clean laps · local WASM";
const NL_INPUT_LABEL = "Ask a question about 2023–2025 F1 telemetry and results";

async function expectNoSeriousA11yViolations(page: Page, viewName: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  const severe = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );

  if (severe.length > 0) {
    const summary = severe
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
      )
      .join("\n");
    expect(severe, `Axe violations in ${viewName}:\n${summary}`).toEqual([]);
  }
}

test.describe("accessibility audit (axe-core WCAG 2.1 AA)", () => {
  test("passes with zero serious or critical violations across Daily Game, Telemetry Verdict, Explorer, SQL Inspector, Rejected, and Unrecognized views", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });
    await expect(page.getByTestId("daily-panel")).toBeVisible();

    // 1. Initial Daily Game landing view (before answer)
    await expectNoSeriousA11yViolations(page, "Daily Game initial view");

    // 2. Daily Game answered view (Telemetry Verdict Monitor + Visualizer)
    await page.getByTestId("verdict-verified").click();
    await expect(page.getByTestId("daily-round-feedback")).toBeVisible();
    await expect(page.getByTestId("receipt-card")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "Daily Game answered view");

    // 3. Explore Data view with Pinned board & SQL Inspector open
    await page.getByTestId("mode-explorer-btn").click();
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");
    await page.getByTestId("tear-pin-btn").click();
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);
    await page.getByTestId("toggle-inspector-btn").click();
    await expect(page.getByTestId("inspector-sql")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "Explorer + Pinned + SQL Inspector");

    // 4. REJECTED Telemetry Verdict (avg_of_race_means)
    await page.getByTestId("toggle-filters-btn").click();
    await page.getByLabel("Race or round range").selectOption("FULL");
    await page.getByLabel("Aggregation method").selectOption("avg_of_race_means");
    await expect(page.getByTestId("receipt-stamp").first()).toContainText("REJECTED");
    await expectNoSeriousA11yViolations(page, "Rejected telemetry verdict");

    // 5. Unrecognized query ("bananas")
    const nlInput = page.getByLabel(NL_INPUT_LABEL);
    await nlInput.fill("bananas");
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByTestId("nl-unrecognized")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "bananas unrecognized view");
  });

  test("full keyboard-only flow via Tab/Enter without mouse and single aria-live stamp", async ({
    page,
    browserName,
  }) => {
    const tabKey = browserName === "webkit" ? "Alt+Tab" : "Tab";
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    async function tabUntilFocused(matcher: () => Promise<boolean>, maxTabs = 45) {
      for (let i = 0; i < maxTabs; i++) {
        await page.keyboard.press(tabKey);
        if (await matcher()) return;
      }
      throw new Error("Target element was not reached via Tab");
    }

    await page.keyboard.press(tabKey);
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();

    // Answer Round 1 via keyboard
    await tabUntilFocused(() =>
      page.getByTestId("verdict-verified").evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("daily-round-feedback")).toBeVisible();

    // Pin evidence via keyboard
    await tabUntilFocused(() =>
      page.getByTestId("tear-pin-btn").evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    await expect(page.locator('[data-testid="receipt-stamp"][aria-live="polite"]')).toHaveCount(1);

    // Remove pinned card via keyboard
    await tabUntilFocused(() =>
      page
        .getByTestId("pinned-receipt")
        .first()
        .getByRole("button", { name: /Remove/ })
        .evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(0);
  });

  test("disables pin animation when prefers-reduced-motion is reduce", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText(ENGINE_READY_TEXT, {
      timeout: 20_000,
    });

    await page.getByTestId("mode-explorer-btn").click();
    await page.getByTestId("tear-pin-btn").click();
    const pinned = page.getByTestId("pinned-receipt").first();
    await expect(pinned).toBeVisible();
    const animName = await pinned.evaluate((el) => getComputedStyle(el).animationName);
    expect(animName).toBe("none");
  });
});
