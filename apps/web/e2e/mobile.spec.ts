import { expect, test } from "@playwright/test";

test.describe("mobile viewport (375x812)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("loads with no horizontal scroll, full-width receipt, 44x44 buttons, collapsible inspector, and usable Liar Mode", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-status")).toContainText("25,525 rows · local WASM", {
      timeout: 20_000,
    });

    // Zero horizontal overflow
    const hasHorizontalScroll = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalScroll).toBe(false);

    // Receipt takes available width (375 - 24px workspace padding = ~351px)
    const receiptBox = await page.getByTestId("receipt-card").boundingBox();
    expect(receiptBox).not.toBeNull();
    expect(receiptBox?.width ?? 0).toBeGreaterThanOrEqual(330);

    // Inspector is collapsed by default on mobile and opens via button below results
    await expect(page.getByTestId("inspector-sql")).toHaveCount(0);
    const toggleBtn = page.getByTestId("mobile-inspector-toggle");
    await expect(toggleBtn).toBeVisible();
    await toggleBtn.click();
    await expect(page.getByTestId("inspector-sql")).toBeVisible();

    // All visible buttons meet >= 44x44 touch target minimum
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

    // Liar Mode is fully usable on mobile with zero horizontal scroll
    await page.getByTestId("liar-mode-toggle").click();
    await expect(page.getByTestId("liar-panel")).toBeVisible();
    await expect(page.getByTestId("receipt-stamp").first()).toContainText("REJECTED");
    await page.getByTestId("reveal-trick-btn").click();
    await expect(page.getByTestId("liar-explanation")).toBeVisible();
    await page.getByTestId("next-lie-btn").click();
    await expect(page.getByTestId("liar-trap-label")).toContainText("Trap 2/4");

    const liarOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(liarOverflow).toBe(false);
  });
});
