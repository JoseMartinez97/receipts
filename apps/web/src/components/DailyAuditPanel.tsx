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
  readonly inspectorOpen?: boolean;
  readonly onToggleInspector?: () => void;
  readonly onSelectRound: (index: number) => void;
  readonly onGuess: (
    round: DailyChallengeRound,
    guess: AuditVerdictChoice,
    evaluation: RoundEvaluation,
  ) => void;
  readonly onPinRound: (round: DailyChallengeRound, verification: VerificationResult) => void;
  readonly onPlayBonus: () => void;
}

const TRAP_OPTIONS: ReadonlyArray<{
  readonly choice: AuditVerdictChoice;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    choice: "avg_of_ratios",
    label: "✗ Mean of race means",
    hint: "Averages race averages instead of weighting every lap/stop",
  },
  {
    choice: "incomparable_windows",
    label: "✗ Unequal windows",
    hint: "Compares different round counts or mismatched stint lengths",
  },
  {
    choice: "ungrounded_prose",
    label: "✗ Invented stat",
    hint: "Cites a figure that doesn't exist in the telemetry",
  },
  {
    choice: "simpson_paradox",
    label: "✗ Simpson's paradox",
    hint: "Overall pace flips because of tyre compound or stint mix",
  },
];

export function DailyAuditPanel({
  challenge,
  progress,
  activeIndex,
  verifications,
  results = {},
  simpsonByRound = {},
  inspectorOpen = false,
  onToggleInspector,
  onSelectRound,
  onGuess,
  onPinRound,
  onPlayBonus,
}: DailyAuditPanelProps) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  if (!challenge || challenge.rounds.length === 0) {
    return (
      <section className="card" aria-busy="true">
        <p className="card-label">Loading 66,484 F1 laps in local DuckDB-WASM…</p>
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

  const verifiedSelected = currentGuess === "verified";
  const verifiedExpected = Boolean(currentEval && currentRound.expectedVerdict === "verified");

  return (
    <section className="liar-stage" aria-label="Daily 5-round F1 audit" data-testid="daily-panel">
      <div className="mission-banner">
        <div className="mission-copy">
          <h1 className="mission-title">Spot the F1 Stat Lie</h1>
          <p className="mission-subtitle">
            An AI analyst makes <strong>5 claims</strong> about real 2023–2025 Formula 1 races. Call
            whether each claim holds up or hides a statistical trap — then see live DuckDB telemetry
            prove it.
          </p>
        </div>
        <ol className="mission-steps" aria-label="How to play">
          <li className="mission-step">
            <span className="mission-step-num tabular">01</span>
            <span>Read the pundit's claim below</span>
          </li>
          <li className="mission-step">
            <span className="mission-step-num tabular">02</span>
            <span>Call Verified or pick the statistical trap</span>
          </li>
          <li className="mission-step">
            <span className="mission-step-num tabular">03</span>
            <span>Inspect the live telemetry verdict &amp; SQL</span>
          </li>
        </ol>
      </div>

      <div className="card">
        <div className="daily-topbar">
          <div>
            <p className="card-label" style={{ margin: 0 }} data-testid="daily-header-label">
              {isBonus
                ? `Bonus Audit Slate #${challenge.variant}`
                : `Daily Telemetry Challenge · ${challenge.dateKey}`}
            </p>
            <p className="daily-stats tabular" data-testid="daily-score-stats">
              Round <strong>{currentRound.index}</strong> of {rounds.length} · Score:{" "}
              <strong>{totalScore}</strong>/{rounds.length * 100}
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

        <p className="liar-context" style={{ marginTop: 12 }}>
          {currentRound.contextTag}
        </p>

        <blockquote className="liar-quote" data-testid="daily-analyst-quote">
          <span className="liar-quote-prefix">AI Analyst Claim:</span> “{currentRound.analystQuote}”
        </blockquote>

        <div className="verdict-groups">
          <div className="verdict-group">
            <p className="verdict-group-label">Is this claim backed by telemetry?</p>
            <button
              type="button"
              className={`daily-verdict-btn daily-verdict-btn--verified ${verifiedSelected ? "daily-verdict-btn--selected" : ""} ${verifiedExpected ? "daily-verdict-btn--truth" : ""}`}
              data-testid="verdict-verified"
              disabled={Boolean(currentGuess) || !activeVerification}
              onClick={() => handleAnswer("verified")}
            >
              <span className="daily-verdict-title">✓ True — Verified by telemetry</span>
              <span className="daily-verdict-hint">
                No statistical trick; the numbers and methodology hold up
              </span>
            </button>
          </div>

          <fieldset className="verdict-group verdict-group--traps" aria-label="Or call a trap">
            <legend className="verdict-group-label">
              Or call the statistical trap (+100 pts exact · +40 pts any trap)
            </legend>
            <div className="daily-verdicts">
              {TRAP_OPTIONS.map((opt) => {
                const selected = currentGuess === opt.choice;
                const isExpected = Boolean(
                  currentEval && currentRound.expectedVerdict === opt.choice,
                );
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
            </div>
          </fieldset>
        </div>

        {currentEval && (
          <div
            className={`banner ${currentEval.correct ? "banner--verified" : "banner--warning"}`}
            role="status"
            data-testid="daily-round-feedback"
            style={{ marginTop: 14 }}
          >
            <div>
              <p className="banner-title">
                {currentEval.correct
                  ? `+${currentEval.scoreAwarded} pts · Exact call!`
                  : currentEval.scoreAwarded > 0
                    ? `+${currentEval.scoreAwarded} pts · You caught the lie — exact flaw: ${currentRound.expectedLabel}`
                    : `0 pts · Telemetry verdict: ${currentRound.expectedLabel}`}
              </p>
              <p className="banner-body">{currentRound.explanation}</p>
            </div>
            <div className="liar-actions">
              {onToggleInspector && (
                <button type="button" className="btn" onClick={onToggleInspector}>
                  {inspectorOpen ? "Hide SQL" : "Inspect SQL"}
                </button>
              )}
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
                Pin evidence <kbd className="kbd">P</kbd>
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
