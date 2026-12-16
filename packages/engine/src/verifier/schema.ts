import { z } from "zod";
import { QueryASTSchema } from "../ast/schema.js";

export const ViolationCodeSchema = z.enum([
  // Layer 1 — execution
  "VALUE_MISMATCH",
  "EMPTY_RESULT",
  // Layer 2 — methodology
  "AVG_OF_RATIOS",
  "INCOMPARABLE_WINDOWS",
  "OVERLAPPING_WINDOWS",
  "PHANTOM_SEGMENT",
  "SIMPSON_PARADOX",
  // Layer 3 — prose grounding
  "UNGROUNDED_PROSE_NUMBER",
  "CONTRADICTED_CAUSAL_PROSE",
]);
export type ViolationCode = z.infer<typeof ViolationCodeSchema>;

export interface VerificationIssue {
  readonly layer: 1 | 2 | 3;
  readonly code: ViolationCode;
  /** `error` rejects the claim; `warning` keeps it but prints a caveat on the receipt. */
  readonly severity: "error" | "warning";
  readonly message: string;
}

export const ClaimUnitSchema = z.enum([
  "ratio", // e.g. 0.286 -> "28.6%"
  "relative_delta", // e.g. -0.261 -> "-26.1%"
  "absolute_delta", // e.g. -0.101 -> "-10.1 pp"
  "eur",
  "count",
]);
export type ClaimUnit = z.infer<typeof ClaimUnitSchema>;

/**
 * What the LLM must return instead of free text: one scalar number, the exact
 * query that should reproduce it, and the sentence that will be printed.
 */
export const StructuredClaimSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    ast: QueryASTSchema,
    claimedValue: z.number().finite(),
    unit: ClaimUnitSchema,
    prose: z.string().min(1).max(500),
  })
  .refine((c) => c.ast.groupBy.length === 0, {
    message: "A claim must be a single number: its AST cannot have groupBy",
    path: ["ast", "groupBy"],
  })
  .refine(
    (c) =>
      !(c.unit === "relative_delta" || c.unit === "absolute_delta") || !!c.ast.comparisonWindow,
    { message: "Delta units require a comparisonWindow", path: ["unit"] },
  );

export type StructuredClaim = z.infer<typeof StructuredClaimSchema>;
export type StructuredClaimInput = z.input<typeof StructuredClaimSchema>;

export interface VerificationResult {
  readonly claimId: string;
  readonly status: "verified" | "rejected";
  /** The value the engine actually computed, or null if the query returned nothing. */
  readonly actualValue: number | null;
  readonly claimedValue: number;
  readonly issues: readonly VerificationIssue[];
  /** The SQL that was executed for Layer 1 — the receipt's evidence. */
  readonly sql: string;
  /** Recomputed truth when a fixable L1/L2 error occurred (e.g. ratio_of_sums or matched window). */
  readonly correctedValue?: number;
  /** SQL used to compute `correctedValue`. */
  readonly correctedSql?: string;
}
