import { DATASET_WINDOWS } from "@receipts/engine";
import { describe, expect, it } from "vitest";
import {
  addPinnedReceipt,
  loadPinnedReceipts,
  MAX_PINNED_RECEIPTS,
  PINNED_STORAGE_KEY,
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

function makeMemoryStorage(initial: Record<string, string>): Pick<Storage, "getItem"> {
  return {
    getItem(key: string) {
      return initial[key] ?? null;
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

  it("returns an empty array on corrupt JSON without throwing", () => {
    const storage = makeMemoryStorage({ [PINNED_STORAGE_KEY]: "{not-valid-json" });
    expect(loadPinnedReceipts(storage)).toEqual([]);
  });

  it("keeps valid items and discards malformed entries", () => {
    const valid = makeItem(1);
    const broken = { pinId: "bad", claim: { metric: "nonexistent" } };
    const storage = makeMemoryStorage({
      [PINNED_STORAGE_KEY]: JSON.stringify([valid, broken]),
    });

    const loaded = loadPinnedReceipts(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.pinId).toBe("pin_1");
  });

  it("ignores legacy receipts:pinned:v1 entries", () => {
    const storage = makeMemoryStorage({
      "receipts:pinned:v1": JSON.stringify([makeItem(1)]),
    });
    expect(PINNED_STORAGE_KEY).toBe("receipts:pinned:v2");
    expect(loadPinnedReceipts(storage)).toEqual([]);
  });
});
