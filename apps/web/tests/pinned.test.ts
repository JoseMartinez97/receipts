import { DATASET_WINDOWS } from "@receipts/engine";
import { describe, expect, it } from "vitest";
import {
  addPinnedReceipt,
  MAX_PINNED_RECEIPTS,
  type PinnedReceiptItem,
  removePinnedReceipt,
} from "../src/pinned.js";

function makeItem(n: number): PinnedReceiptItem {
  return {
    pinId: `pin_${n}`,
    pinnedAt: "2026-12-16T20:00:00Z",
    claim: {
      id: `c_${n}`,
      title: `Claim ${n}`,
      ast: {
        metric: "sessions",
        method: "count",
        window: DATASET_WINDOWS.current,
        filters: [],
        groupBy: [],
      },
      claimedValue: n,
      unit: "count",
      prose: `Sessions reached ${n}.`,
    },
    verification: {
      claimId: `c_${n}`,
      status: "verified",
      actualValue: n,
      claimedValue: n,
      issues: [],
      sql: "SELECT COUNT(*) FROM checkout_sessions",
    },
  };
}

describe("pinned receipts store", () => {
  it("caps pinned receipts at 6 and evicts the oldest", () => {
    let items: PinnedReceiptItem[] = [];
    for (let i = 1; i <= MAX_PINNED_RECEIPTS + 2; i++) {
      items = addPinnedReceipt(items, makeItem(i));
    }

    expect(items).toHaveLength(MAX_PINNED_RECEIPTS);
    expect(items[0]?.pinId).toBe("pin_8");
    expect(items[items.length - 1]?.pinId).toBe("pin_3");
  });

  it("removes a pinned receipt by pinId", () => {
    const items = [makeItem(1), makeItem(2)];
    const after = removePinnedReceipt(items, "pin_1");
    expect(after.map((i) => i.pinId)).toEqual(["pin_2"]);
  });
});
