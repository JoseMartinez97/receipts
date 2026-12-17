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
});
