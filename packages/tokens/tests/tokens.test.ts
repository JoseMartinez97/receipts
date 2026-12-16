import { describe, expect, it } from "vitest";
import { buildCssVariables, buildThemeStylesheet, tokens } from "../src/index.js";

describe("@receipts/tokens", () => {
  it("emits distinct surface palettes for receipt and compact modes", () => {
    const receipt = buildCssVariables("receipt");
    const compact = buildCssVariables("compact");

    expect(receipt["--rc-bg-surface"]).toBe(tokens.color.paper.surface);
    expect(compact["--rc-bg-surface"]).toBe(tokens.color.compact.surface);
    expect(receipt["--rc-bg-surface"]).not.toBe(compact["--rc-bg-surface"]);
  });

  it("includes prefers-reduced-motion overrides in generated stylesheet", () => {
    const css = buildThemeStylesheet();

    expect(css).toContain('[data-surface="receipt"]');
    expect(css).toContain('[data-surface="compact"]');
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("--rc-motion-stamp-drop: 0ms;");
  });
});
