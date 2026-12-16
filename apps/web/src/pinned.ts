import type { StructuredClaim, VerificationResult } from "@receipts/engine";

export const PINNED_STORAGE_KEY = "receipts:pinned:v1";
export const MAX_PINNED_RECEIPTS = 6;

export interface PinnedReceiptItem {
  readonly pinId: string;
  readonly pinnedAt: string;
  readonly claim: StructuredClaim;
  readonly verification: VerificationResult;
  readonly currentHeadline?: string;
  readonly cashierLabel?: string;
}

export function addPinnedReceipt(
  existing: readonly PinnedReceiptItem[],
  item: PinnedReceiptItem,
): PinnedReceiptItem[] {
  const next = [item, ...existing];
  return next.slice(0, MAX_PINNED_RECEIPTS);
}

export function removePinnedReceipt(
  existing: readonly PinnedReceiptItem[],
  pinId: string,
): PinnedReceiptItem[] {
  return existing.filter((item) => item.pinId !== pinId);
}

export function loadPinnedReceipts(
  storage: Pick<Storage, "getItem"> = window.localStorage,
): PinnedReceiptItem[] {
  try {
    const raw = storage.getItem(PINNED_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as PinnedReceiptItem[]).slice(0, MAX_PINNED_RECEIPTS);
  } catch {
    return [];
  }
}

export function savePinnedReceipts(
  items: readonly PinnedReceiptItem[],
  storage: Pick<Storage, "setItem"> = window.localStorage,
): void {
  try {
    storage.setItem(PINNED_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_PINNED_RECEIPTS)));
  } catch {
    // Storage quota or private browsing restriction — fail silently
  }
}
