import type { AuditVerdictChoice, RoundEvaluation } from "@receipts/engine";
import { z } from "zod";

export const DAILY_STORAGE_KEY = "receipts:daily:v1";

const VerdictSchema = z.enum([
  "verified",
  "avg_of_ratios",
  "incomparable_windows",
  "ungrounded_prose",
  "simpson_paradox",
]);

const RoundEvaluationSchema = z.object({
  correct: z.boolean(),
  scoreAwarded: z.number(),
  actualStamp: z.enum(["Verified", "Verified with caveats", "Inconclusive", "Rejected"]),
  detectedVerdict: VerdictSchema,
});

const DailyProgressSchema = z.object({
  dateKey: z.string(),
  streak: z.number().int().min(0),
  lastCompletedDate: z.string().nullable(),
  bestScore: z.number().int().min(0),
  guesses: z.record(z.string(), VerdictSchema),
  evaluations: z.record(z.string(), RoundEvaluationSchema),
});

export interface DailyProgressState {
  readonly dateKey: string;
  readonly streak: number;
  readonly lastCompletedDate: string | null;
  readonly bestScore: number;
  readonly guesses: Record<string, AuditVerdictChoice>;
  readonly evaluations: Record<string, RoundEvaluation>;
}

export function getTodayUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function previousUtcDateKey(dateKey: string): string {
  const ms = Date.parse(`${dateKey}T00:00:00Z`) - 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function loadDailyProgress(
  dateKey = getTodayUtcDateKey(),
  storage: Pick<Storage, "getItem"> = window.localStorage,
): DailyProgressState {
  const fallback: DailyProgressState = {
    dateKey,
    streak: 0,
    lastCompletedDate: null,
    bestScore: 0,
    guesses: {},
    evaluations: {},
  };

  try {
    const raw = storage.getItem(DAILY_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = DailyProgressSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return fallback;
    const d = parsed.data;
    if (d.dateKey === dateKey) return d;
    // New UTC day: keep streak if yesterday was completed cleanly, reset today's guesses
    const yesterday = previousUtcDateKey(dateKey);
    const keepStreak = d.lastCompletedDate === yesterday ? d.streak : 0;
    return {
      dateKey,
      streak: keepStreak,
      lastCompletedDate: d.lastCompletedDate,
      bestScore: d.bestScore,
      guesses: {},
      evaluations: {},
    };
  } catch {
    return fallback;
  }
}

export function saveDailyProgress(
  state: DailyProgressState,
  storage: Pick<Storage, "setItem"> = window.localStorage,
): void {
  try {
    storage.setItem(DAILY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore private mode / quota errors
  }
}
