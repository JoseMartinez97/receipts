import { describe, expect, it } from "vitest";
import {
  DATASET_WINDOWS,
  DEFAULT_SOCARRAT_SEED,
  generateSocarratDataset,
  MARKETS,
} from "../src/index.js";

describe("Socarrat & Co. seeded dataset", () => {
  it("is 100% deterministic for the same seed", () => {
    const a = generateSocarratDataset({ seed: DEFAULT_SOCARRAT_SEED });
    const b = generateSocarratDataset({ seed: DEFAULT_SOCARRAT_SEED });

    expect(a.length).toBeGreaterThan(20_000);
    expect(a.length).toBe(b.length);
    expect(a[0]).toEqual(b[0]);
    expect(a[a.length - 1]).toEqual(b[b.length - 1]);
  });

  it("covers all 10 EU markets and enforces funnel monotonicity", () => {
    const rows = generateSocarratDataset();
    const seenMarkets = new Set(rows.map((r) => r.market));

    expect(seenMarkets.size).toBe(MARKETS.length);
    for (const row of rows) {
      if (row.completed_order === 1) {
        expect(row.reached_payment).toBe(1);
        expect(row.reached_shipping).toBe(1);
        expect(row.order_value_eur).toBeGreaterThan(0);
      } else {
        expect(row.order_value_eur).toBe(0);
      }
    }
  });

  it("exhibits a genuine Simpson's Paradox in Germany (DE)", () => {
    const rows = generateSocarratDataset();
    const deRows = rows.filter((r) => r.market === "DE");

    const calcRate = (subset: typeof deRows) =>
      subset.reduce((acc, r) => acc + r.completed_order, 0) / subset.length;

    const baseline = deRows.filter(
      (r) =>
        r.event_date >= DATASET_WINDOWS.baseline.start &&
        r.event_date <= DATASET_WINDOWS.baseline.end,
    );
    const current = deRows.filter(
      (r) =>
        r.event_date >= DATASET_WINDOWS.current.start &&
        r.event_date <= DATASET_WINDOWS.current.end,
    );

    const aggBaseline = calcRate(baseline);
    const aggCurrent = calcRate(current);

    const desktopBaseline = calcRate(baseline.filter((r) => r.device === "desktop"));
    const desktopCurrent = calcRate(current.filter((r) => r.device === "desktop"));

    const mobileBaseline = calcRate(baseline.filter((r) => r.device === "mobile"));
    const mobileCurrent = calcRate(current.filter((r) => r.device === "mobile"));

    // Aggregate DE conversion drops sharply (> 15% relative drop)
    expect(aggCurrent).toBeLessThan(aggBaseline * 0.85);
    // Yet BOTH desktop and mobile individually improved
    expect(desktopCurrent).toBeGreaterThan(desktopBaseline);
    expect(mobileCurrent).toBeGreaterThan(mobileBaseline);

    // Pin realised values for the default seed (documented in README).
    const mobileShare = (subset: typeof deRows) =>
      subset.filter((r) => r.device === "mobile").length / subset.length;
    expect(aggBaseline).toBeCloseTo(0.387, 2);
    expect(aggCurrent).toBeCloseTo(0.286, 2);
    expect(desktopBaseline).toBeCloseTo(0.458, 2);
    expect(desktopCurrent).toBeCloseTo(0.502, 2);
    expect(mobileBaseline).toBeCloseTo(0.185, 2);
    expect(mobileCurrent).toBeCloseTo(0.215, 2);
    expect(mobileShare(baseline)).toBeCloseTo(0.261, 2);
    expect(mobileShare(current)).toBeCloseTo(0.752, 2);
  });
});
