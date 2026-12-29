import {
  type StructuredClaim,
  StructuredClaimSchema,
  type VerificationResult,
  ViolationCodeSchema,
} from "@receipts/engine";
import { z } from "zod";

export const PINNED_STORAGE_KEY = "receipts:pinned:v3";
export const MAX_PINNED_RECEIPTS = 6;

export interface PinnedReceiptItem {
  readonly pinId: string;
  readonly pinnedAt: string;
  readonly claim: StructuredClaim;
  readonly verification: VerificationResult;
  readonly currentHeadline?: string;
  readonly cashierLabel?: string;
}

const VerificationIssueSchema = z.object({
  layer: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  code: ViolationCodeSchema,
  severity: z.enum(["error", "warning", "inconclusive"]),
  message: z.string(),
});

const VerificationResultSchema = z.object({
  claimId: z.string().min(1),
  status: z.enum(["verified", "rejected", "inconclusive"]),
  actualValue: z.number().nullable(),
  claimedValue: z.number(),
  issues: z.array(VerificationIssueSchema),
  sql: z.string(),
  correctedValue: z.number().optional(),
  correctedSql: z.string().optional(),
});

export const PinnedReceiptItemSchema = z.object({
  pinId: z.string().min(1),
  pinnedAt: z.string().min(1),
  claim: StructuredClaimSchema,
  verification: VerificationResultSchema,
  currentHeadline: z.string().optional(),
  cashierLabel: z.string().optional(),
});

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

    const valid: PinnedReceiptItem[] = [];
    for (const entry of parsed) {
      const checked = PinnedReceiptItemSchema.safeParse(entry);
      if (checked.success) {
        const d = checked.data;
        const v = d.verification;
        valid.push({
          pinId: d.pinId,
          pinnedAt: d.pinnedAt,
          claim: d.claim,
          verification: {
            claimId: v.claimId,
            status: v.status,
            actualValue: v.actualValue,
            claimedValue: v.claimedValue,
            issues: v.issues,
            sql: v.sql,
            ...(v.correctedValue !== undefined ? { correctedValue: v.correctedValue } : {}),
            ...(v.correctedSql !== undefined ? { correctedSql: v.correctedSql } : {}),
          },
          ...(d.currentHeadline !== undefined ? { currentHeadline: d.currentHeadline } : {}),
          ...(d.cashierLabel !== undefined ? { cashierLabel: d.cashierLabel } : {}),
        });
      }
      if (valid.length >= MAX_PINNED_RECEIPTS) break;
    }
    return valid;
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
    // Ignore storage quota or private browsing failures cleanly
  }
}
