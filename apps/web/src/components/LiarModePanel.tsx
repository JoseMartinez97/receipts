import type { LiarTrapFixture, VerificationResult } from "@receipts/engine";
import { Receipt } from "./Receipt.js";

interface LiarModePanelProps {
  readonly trap: LiarTrapFixture | null;
  readonly verification: VerificationResult | null;
  readonly revealed: boolean;
  readonly onReveal: () => void;
  readonly onNext: () => void;
  readonly onPin?: () => void;
}

export function LiarModePanel({
  trap,
  verification,
  revealed,
  onReveal,
  onNext,
  onPin,
}: LiarModePanelProps) {
  if (!trap || !verification) {
    return (
      <section className="card" aria-busy="true">
        <p className="card-label">Loading F1 Liar Mode trap…</p>
      </section>
    );
  }

  return (
    <section className="liar-stage" aria-label="Liar Mode" data-testid="liar-panel">
      <div className="card liar-banner">
        <div className="liar-header">
          <div>
            <p className="card-label" style={{ margin: 0 }} data-testid="liar-trap-label">
              Liar Mode · {trap.label}
            </p>
            <p className="liar-context">{trap.contextTag}</p>
          </div>
          <div className="liar-actions">
            <button
              type="button"
              className="btn"
              data-testid="reveal-trick-btn"
              onClick={onReveal}
              aria-expanded={revealed}
            >
              {revealed ? "Trick revealed" : "Reveal the trick"}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              data-testid="next-lie-btn"
              onClick={onNext}
            >
              Next lie →
            </button>
          </div>
        </div>

        <blockquote className="liar-quote" data-testid="analyst-quote">
          <span className="liar-quote-prefix">The analyst says:</span> “{trap.analystQuote}”
        </blockquote>

        {revealed && (
          <div className="liar-explanation" role="status" data-testid="liar-explanation">
            <strong>The trick:</strong> {trap.explanation}
          </div>
        )}
      </div>

      <div className="receipt-stage">
        <Receipt
          claim={trap.claim}
          verification={verification}
          cashierLabel="F1 Analyst"
          actionSlot={
            onPin ? (
              <button type="button" className="btn" data-testid="tear-pin-btn" onClick={onPin}>
                Tear &amp; pin <kbd className="kbd">P</kbd>
              </button>
            ) : undefined
          }
        />
      </div>
    </section>
  );
}
