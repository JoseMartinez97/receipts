import { z } from "zod";
import { QueryASTSchema } from "../ast/schema.js";

export const ViolationCodeSchema = z.enum([
  "AVG_OF_RATIOS",
  "INCOMPARABLE_WINDOWS",
  "OVERLAPPING_WINDOWS",
  "PHANTOM_SEGMENT",
  "SIMPSON_PARADOX",
  "VALUE_MISMATCH",
  "UNGROUNDED_PROSE_NUMBER",
]);
export type ViolationCode = z.infer<typeof ViolationCodeSchema>;

export interface VerificationIssue {
  readonly layer: 1 | 2 | 3;
  readonly code: ViolationCode;
  readonly severity: "error" | "warning";
  readonly message: string;
}

export const StructuredClaimSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  ast: QueryASTSchema,
  claimedValue: z.number(),
  unit: z.enum(["ratio", "relative_delta", "eur", "count"]),
  prose: z.string().min(1),
});

export type StructuredClaim = z.infer<typeof StructuredClaimSchema>;
