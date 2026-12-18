import {
  type AuditVerdictChoice,
  type DailyChallengeRound,
  type DailyChallengeSet,
  evaluateAuditGuess,
  formatDailyShareSummary,
  type QueryExecutionResult,
  type RoundEvaluation,
  type SimpsonFinding,
  type VerificationResult,
} from "@receipts/engine";
import { useState } from "react";
import type { DailyProgressState } from "../daily-store.js";
import { Receipt } from "./Receipt.js";
import { TelemetryVisualizer } from "./TelemetryVisualizer.js";

interface DailyAuditPanelProps {
  readonly challenge: DailyChallengeSet | null;
  readonly progress: DailyProgressState;
  readonly activeIndex: number;
  readonly verifications: Record<string, VerificationResult>;
  readonly results?: Record<string, QueryExecutionResult>;
  readonly simpsonByRound?: Record<string, readonly SimpsonFinding[]>;
  readonly onSelectRound: (index: number) => void;
  readonly onGuess: (
    round: DailyChallengeRound,
    guess: AuditVerdictChoice,
    evaluation: RoundEvaluation,
  ) => void;
  readonly onPinRound: (round: DailyChallengeRound, verification: VerificationResult) => void;
  readonly onPlayBonus: () => void;
}

const VERDICT_OPTIONS: ReadonlyArray<{
  readonly choice: AuditVerdictChoice;
  readonly label: string;
  readonly hint: string;
}> = [
  { choice: "verified", label: "✓ Verified", hint: "Backed cleanly by telemetry" },
  { choice: "avg_of_ratios", label: "✗ Mean of race means", hint: "Unweighted race averages" },
  {
    choice: "incomparable_windows",
    label: "✗ Incomparable windows",
    hint: "Unequal rounds or stint length",
  },
  { choice: "ungrounded_prose", label: "✗ Invented stat", hint: "Number not backed by SQL" },
  {
    choice: "simpson_paradox",
    label: "✗ Simpson's paradox lie",
    hint: "Compound/stint mix reversal",
  },
];

export function DailyAuditPanel({
  challenge,
  progress,
  activeIndex,
  verifications,
  results = {},
  simpsonByRound = {},
  onSelectRound,
  onGuess,
  onPinRound,
  onPlayBonus,
}: DailyAuditPanelProps) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  if (!challenge || challenge.rounds.length === 0) {
    return (
      <section className="card" aria-busy="true">
        <p className="card-label">Dealing today's 5 F1 audit rounds in DuckDB-WASM…</p>
      </section>
    );
  }

  const rounds = challenge.rounds;
  const currentRound = rounds[activeIndex] ?? rounds[0];
  if (!currentRound) return null;

  const isBonus = challenge.variant > 0;
  const activeVerification = verifications[currentRound.roundId] ?? null;
  const currentGuess = progress.guesses[currentRound.roundId];
  const currentEval = progress.evaluations[currentRound.roundId];

  const completedEvals = rounds
    .map((r) => progress.evaluations[r.roundId])
    .filter((e): e is RoundEvaluation => e !== undefined);
  const allCompleted = completedEvals.length === rounds.length;
  const totalScore = completedEvals.reduce((sum, e) => sum + e.scoreAwarded, 0);

  function handleAnswer(choice: AuditVerdictChoice) {
    if (!currentRound || !activeVerification || currentGuess) return;
    const evaluation = evaluateAuditGuess(choice, currentRound, activeVerification);
    onGuess(currentRound, choice, evaluation);
  }

  async function handleCopyShare() {
    if (!challenge || !allCompleted) return;
    const summary = formatDailyShareSummary(challenge.dateKey, completedEvals);
    try {
      await navigator.clipboard.writeText(summary);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
    setTimeout(() => setCopyStatus("idle"), 2000);
  }

  return (
    <section className="liar-stage" aria-label="Daily 5-round F1 audit" data-testid="daily-panel">
      <div className="card">
        <div className="daily-topbar">
          <div>
            <p className="card-label" style={{ margin: 0 }} data-testid="daily-header-label">
              {isBonus
                ? `Bonus Audit Slate #${challenge.variant}`
                : `Daily Pit-Wall Audit · ${challenge.dateKey}`}
            </p>
            <p className="daily-stats tabular" data-testid="daily-score-stats">
              Round {currentRound.index}/{rounds.length} · Score: <strong>{totalScore}</strong>/
              {rounds.length * 100}
              {!isBonus && ` · Streak: ${progress.streak}d`}
            </p>
          </div>

          <div className="daily-gantry">
            <div className="gantry-lights" aria-hidden="true">
              {rounds.map((r, idx) => {
                const ev = progress.evaluations[r.roundId];
                const lightCls = !ev
                  ? idx === activeIndex
                    ? "gantry-light--armed"
                    : ""
                  : ev.correct
                    ? "gantry-light--ok"
                    : ev.scoreAwarded > 0
                      ? "gantry-light--partial"
                      : "gantry-light--miss";
                return <span key={r.roundId} className={`gantry-light ${lightCls}`} />;
              })}
            </div>
            <div className="daily-pills" role="tablist" aria-label="Audit rounds">
              {rounds.map((r, idx) => {
                const ev = progress.evaluations[r.roundId];
                const stateClass = !ev
                  ? ""
                  : ev.correct
                    ? "daily-pill--ok"
                    : ev.scoreAwarded > 0
                      ? "daily-pill--partial"
                      : "daily-pill--miss";
                return (
                  <button
                    key={r.roundId}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeIndex}
                    className={`daily-pill ${idx === activeIndex ? "daily-pill--active" : ""} ${stateClass}`}
                    onClick={() => onSelectRound(idx)}
                    aria-label={`Round ${idx + 1}${ev ? (ev.correct ? " correct" : " missed") : ""}`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <p className="liar-context" style={{ marginTop: 10 }}>
          {currentRound.contextTag}
        </p>

        <blockquote className="liar-quote" data-testid="daily-analyst-quote">
          <span className="liar-quote-prefix">The analyst claims:</span> “
          {currentRound.analystQuote}”
        </blockquote>

        <fieldset className="daily-verdicts" aria-label="Choose your audit verdict">
          {VERDICT_OPTIONS.map((opt) => {
            const selected = currentGuess === opt.choice;
            const isExpected = Boolean(currentEval && currentRound.expectedVerdict === opt.choice);
            return (
              <button
                key={opt.choice}
                type="button"
                className={`daily-verdict-btn ${selected ? "daily-verdict-btn--selected" : ""} ${isExpected ? "daily-verdict-btn--truth" : ""}`}
                data-testid={`verdict-${opt.choice}`}
                disabled={Boolean(currentGuess) || !activeVerification}
                onClick={() => handleAnswer(opt.choice)}
              >
                <span className="daily-verdict-title">{opt.label}</span>
                <span className="daily-verdict-hint">{opt.hint}</span>
              </button>
            );
          })}
        </fieldset>

        {currentEval && (
          <div
            className={`banner ${currentEval.correct ? "banner--verified" : "banner--warning"}`}
            role="status"
            data-testid="daily-round-feedback"
            style={{ marginTop: 12 }}
          >
            <div>
              <p className="banner-title">
                {currentEval.correct
                  ? `+${currentEval.scoreAwarded} pts · Exact call!`
                  : currentEval.scoreAwarded > 0
                    ? `+${currentEval.scoreAwarded} pts · You caught the lie, though the exact flaw was ${currentRound.expectedLabel}`
                    : `0 pts · Audited verdict: ${currentRound.expectedLabel}`}
              </p>
              <p className="banner-body">{currentRound.explanation}</p>
            </div>
            {activeIndex < rounds.length - 1 && (
              <button
                type="button"
                className="btn btn--primary"
                data-testid="daily-next-btn"
                onClick={() => onSelectRound(activeIndex + 1)}
              >
                Next round ({activeIndex + 2}/{rounds.length}) →
              </button>
            )}
          </div>
        )}
      </div>

      {currentEval && activeVerification && (
        <div className="receipt-stage">
          <Receipt
            claim={currentRound.claim}
            verification={activeVerification}
            cashierLabel="F1 Analyst"
            actionSlot={
              <button
                type="button"
                className="btn"
                data-testid="tear-pin-btn"
                onClick={() => onPinRound(currentRound, activeVerification)}
              >
                Tear &amp; pin <kbd className="kbd">P</kbd>
              </button>
            }
          />
          <TelemetryVisualizer
            ast={currentRound.claim.ast}
            result={results[currentRound.roundId] ?? null}
            claim={currentRound.claim}
            verification={activeVerification}
            simpsonFindings={simpsonByRound[currentRound.roundId] ?? []}
          />
        </div>
      )}

      {allCompleted && (
        <div className="card daily-summary" data-testid="daily-scorecard">
          <div className="liar-header">
            <div>
              <p className="card-label" style={{ margin: 0 }}>
                Post-Race Audit Scorecard
              </p>
              <p className="daily-scorecard-score tabular">
                {totalScore} / {rounds.length * 100} points (
                {completedEvals.filter((e) => e.correct).length}/{rounds.length} exact calls)
              </p>
            </div>
            <div className="liar-actions">
              <button
                type="button"
                className="btn"
                data-testid="daily-share-btn"
                onClick={() => void handleCopyShare()}
              >
                {copyStatus === "copied"
                  ? "Copied grid!"
                  : copyStatus === "failed"
                    ? "Clipboard unavailable"
                    : "Share scorecard"}
              </button>
              <button
                type="button"
                className="btn btn--primary"
                data-testid="daily-bonus-btn"
                onClick={onPlayBonus}
              >
                Play bonus slate →
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
