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
  "CONTRADICTED_DIRECTION",
  "WRONG_SUBJECT",
  "UNVERIFIABLE_PROSE",
]);
export type ViolationCode = z.infer<typeof ViolationCodeSchema>;

export interface VerificationIssue {
  readonly layer: 1 | 2 | 3;
  readonly code: ViolationCode;
  /**
   * `error` rejects the claim; `warning` keeps it but prints a caveat on the receipt;
   * `inconclusive` means the rules cannot decide, so a person has to.
   */
  readonly severity: "error" | "warning" | "inconclusive";
  readonly message: string;
}

export const ClaimUnitSchema = z.enum([
  "seconds", // e.g. 88.160 -> "88.160s"
  "points", // e.g. 423 -> "423 pts"
  "points_per_round", // e.g. 17.63 -> "17.63 pts/rd"
  "relative_delta", // e.g. -0.245 -> "-24.5%"
  "absolute_delta", // e.g. +0.126 -> "+0.126"
  "count", // e.g. 7 -> "7"
]);
export type ClaimUnit = z.infer<typeof ClaimUnitSchema>;

/**
 * Structured claim required instead of free text: one scalar number,
 * the exact F1 QueryAST that reproduces it, and the prose sentence.
 */
export const StructuredClaimSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    ast: QueryASTSchema,
    claimedValue: z.number().finite(),
    unit: ClaimUnitSchema,
    prose: z.string().min(1).max(600),
  })
  .refine((c) => c.ast.groupBy.length === 0, {
    message: "A claim must be a single number: its AST cannot have groupBy",
    path: ["ast", "groupBy"],
  })
  .refine(
    (c) =>
      !(c.unit === "relative_delta" || c.unit === "absolute_delta") ||
      Boolean(c.ast.comparisonWindow || c.ast.comparisonFilters),
    {
      message: "Delta units require a comparisonWindow or comparisonFilters",
      path: ["unit"],
    },
  );

export type StructuredClaim = z.infer<typeof StructuredClaimSchema>;
export type StructuredClaimInput = z.input<typeof StructuredClaimSchema>;

export interface VerificationResult {
  readonly claimId: string;
  readonly status: "verified" | "rejected" | "inconclusive";
  /** The value the engine actually computed, or null if the query returned nothing. */
  readonly actualValue: number | null;
  readonly claimedValue: number;
  readonly issues: readonly VerificationIssue[];
  /** The SQL that was executed for Layer 1 — the receipt's evidence. */
  readonly sql: string;
  /** Recomputed truth when a fixable L1/L2 error occurred (e.g. weighted vs avg_of_race_means). */
  readonly correctedValue?: number;
  /** SQL used to compute `correctedValue`. */
  readonly correctedSql?: string;
}
