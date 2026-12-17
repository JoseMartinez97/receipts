import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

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
  test("passes with zero serious or critical violations across all 5 core views", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("receipt-stamp")).toContainText("VERIFIED WITH CAVEATS");

    // 1. Initial view
    await expectNoSeriousA11yViolations(page, "initial view");

    // 2. Pinned receipts board
    await page.getByTestId("tear-pin-btn").click();
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);
    await expect(page.getByTestId("pinned-receipt")).toHaveCSS("opacity", "1");
    await expectNoSeriousA11yViolations(page, "pinned receipts board");

    // 3. REJECTED receipt (avg_of_ratios)
    await page.getByLabel("Aggregation method").selectOption("avg_of_ratios");
    await expect(page.getByTestId("receipt-stamp").first()).toContainText("REJECTED");
    await expectNoSeriousA11yViolations(page, "rejected receipt");

    // 4. Unrecognized query ("bananas")
    const nlInput = page.getByLabel("Ask a question about Socarrat & Co. checkout data");
    await nlInput.fill("bananas");
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.getByTestId("nl-unrecognized")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "bananas unrecognized view");

    // 5. Liar Mode with trick revealed
    await page.getByTestId("liar-mode-toggle").click();
    await expect(page.getByTestId("liar-panel")).toBeVisible();
    await expect(page.getByTestId("receipt-stamp").first()).toContainText("REJECTED");
    await page.getByTestId("reveal-trick-btn").click();
    await expect(page.getByTestId("liar-explanation")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "Liar Mode with trick revealed");
  });

  test("full keyboard-only flow via Tab/Enter without mouse and single aria-live stamp", async ({
    page,
    browserName,
  }) => {
    // On macOS WebKit, Option+Tab (Alt+Tab) moves focus through links and buttons.
    const tabKey = browserName === "webkit" ? "Alt+Tab" : "Tab";
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });

    async function tabUntilFocused(matcher: () => Promise<boolean>, maxTabs = 40) {
      for (let i = 0; i < maxTabs; i++) {
        await page.keyboard.press(tabKey);
        if (await matcher()) return;
      }
      throw new Error("Target element was not reached via Tab");
    }

    // 1. First Tab hits the "Skip to results" link
    await page.keyboard.press(tabKey);
    await expect(page.getByRole("link", { name: "Skip to results" })).toBeFocused();

    // 2. Tab to NL input, then editable sentence Market select
    await tabUntilFocused(() =>
      page
        .getByLabel("Ask a question about Socarrat & Co. checkout data")
        .evaluate((el) => el === document.activeElement),
    );
    await tabUntilFocused(() =>
      page.getByLabel("Market").evaluate((el) => el === document.activeElement),
    );

    // 3. Reload cleanly and Tab to Liar Mode toggle, activate with Enter
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });

    await tabUntilFocused(() =>
      page.getByTestId("liar-mode-toggle").evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("liar-panel")).toBeVisible();

    // 4. Tab to "Reveal the trick" and activate with Enter
    await tabUntilFocused(() =>
      page.getByTestId("reveal-trick-btn").evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("liar-explanation")).toBeVisible();

    // 5. Tab to "Next lie" and activate with Enter
    await tabUntilFocused(() =>
      page.getByTestId("next-lie-btn").evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 2/4");

    // 6. Tab to "Tear & pin" and activate with Enter
    await tabUntilFocused(() =>
      page.getByTestId("tear-pin-btn").evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("pinned-receipt")).toHaveCount(1);

    // Only ONE aria-live="polite" receipt stamp exists (pinned receipts do not duplicate announcements)
    await expect(page.locator('[data-testid="receipt-stamp"][aria-live="polite"]')).toHaveCount(1);

    // 7. Tab to "Remove" on the pinned receipt and activate with Enter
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

  test("disables tear-off animation when prefers-reduced-motion is reduce", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });

    await page.getByTestId("tear-pin-btn").click();
    const pinned = page.getByTestId("pinned-receipt").first();
    await expect(pinned).toBeVisible();
    const animName = await pinned.evaluate((el) => getComputedStyle(el).animationName);
    expect(animName).toBe("none");
  });
});
