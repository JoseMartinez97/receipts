import { describe, expect, it } from "vitest";
import { computeReceiptNumber } from "../src/receipt-hash.js";

describe("computeReceiptNumber", () => {
  it("returns a deterministic 8-char uppercase hex digest from SQL + value", async () => {
    const a = await computeReceiptNumber("SELECT 1", -0.26);
    const b = await computeReceiptNumber("SELECT 1", -0.26);
    const c = await computeReceiptNumber("SELECT 1", -0.42);

    expect(a).toMatch(/^[0-9A-F]{8}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
