import type {
  ClaimUnit,
  GroupByDimension,
  StructuredClaim,
  VerificationIssue,
  VerificationResult,
} from "@receipts/engine";
import { useEffect, useRef, useState } from "react";
import { getResultStatusLabel } from "../format.js";
import { computeReceiptNumber } from "../receipt-hash.js";

export interface ReceiptProps {
  readonly claim: StructuredClaim;
  readonly verification: VerificationResult;
  readonly currentHeadline?: string;
  readonly durationMs?: number;
  readonly cashierLabel?: string;
  readonly onBreakDownBy?: (dimension: GroupByDimension) => void;
  readonly actionSlot?: React.ReactNode;
  readonly compact?: boolean;
}

function formatClaimValue(value: number, unit: ClaimUnit): string {
  switch (unit) {
    case "seconds":
      return `${value.toFixed(3)}s`;
    case "points":
      return `${Number.isInteger(value) ? String(value) : value.toFixed(1)} pts`;
    case "points_per_round":
      return `${value.toFixed(2)} pts/rd`;
    case "relative_delta": {
      const pct = value * 100;
      return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
    }
    case "absolute_delta": {
      const sign = value > 0 ? "+" : "";
      return `${sign}${value.toFixed(3)}s`;
    }
    case "count":
      return Math.round(value).toLocaleString("en-US");
  }
}

function layerStatus(
  issues: readonly VerificationIssue[],
  layer: 1 | 2 | 3,
): { symbol: "✓" | "⚠" | "✗"; tone: "ok" | "warn" | "err"; codes: string[] } {
  const layerIssues = issues.filter((i) => i.layer === layer);
  if (layerIssues.some((i) => i.severity === "error")) {
    return {
      symbol: "✗",
      tone: "err",
      codes: layerIssues.map((i) => i.code),
    };
  }
  if (layerIssues.length > 0) {
    return {
      symbol: "⚠",
      tone: "warn",
      codes: layerIssues.map((i) => i.code),
    };
  }
  return { symbol: "✓", tone: "ok", codes: [] };
}

function extractSimpsonDimension(issue: VerificationIssue): GroupByDimension | null {
  if (issue.code !== "SIMPSON_PARADOX") return null;
  const match = /^By (compound|weather):/.exec(issue.message);
  return (match?.[1] as GroupByDimension | undefined) ?? null;
}

function extractUngroundedTokens(issues: readonly VerificationIssue[]): string[] {
  const tokens: string[] = [];
  for (const issue of issues) {
    if (issue.code !== "UNGROUNDED_PROSE_NUMBER") continue;
    const quoted = /^"([^"]+)"/.exec(issue.message);
    if (quoted?.[1]) {
      tokens.push(quoted[1]);
    }
  }
  return [...new Set(tokens)];
}

function renderAnnotatedProse(prose: string, ungroundedTokens: readonly string[]): React.ReactNode {
  if (ungroundedTokens.length === 0) return prose;
  const escaped = ungroundedTokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(?<![A-Za-z])(${escaped.join("|")})(%)?`, "g");
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;

  for (const match of prose.matchAll(re)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      parts.push(prose.slice(lastIndex, idx));
    }
    const full = match[0];
    parts.push(
      <del
        key={`${idx}-${full}`}
        className="receipt-prose-bad"
        data-testid="receipt-ungrounded-token"
      >
        {full} [ungrounded]
      </del>,
    );
    lastIndex = idx + full.length;
  }

  if (lastIndex < prose.length) {
    parts.push(prose.slice(lastIndex));
  }
  return parts;
}

/** Crisp SVG serrated thermal paper edge — zero external assets. */
function SerratedEdge({ position }: { readonly position: "top" | "bottom" }) {
  const points =
    position === "bottom"
      ? "0,0 10,8 20,0 30,8 40,0 50,8 60,0 70,8 80,0 90,8 100,0 110,8 120,0 130,8 140,0 150,8 160,0 170,8 180,0 190,8 200,0 210,8 220,0 230,8 240,0 250,8 260,0 270,8 280,0 290,8 300,0 310,8 320,0 330,8 340,0 350,8 360,0 370,8 380,0 390,8 400,0"
      : "0,8 10,0 20,8 30,0 40,8 50,0 60,8 70,0 80,8 90,0 100,8 110,0 120,8 130,0 140,8 150,0 160,8 170,0 180,8 190,0 200,8 210,0 220,8 230,0 240,8 250,0 260,8 270,0 280,8 290,0 300,8 310,0 320,8 330,0 340,8 350,0 360,8 370,0 380,8 390,0 400,8";

  return (
    <svg
      className={`receipt-teeth receipt-teeth--${position}`}
      viewBox="0 0 400 8"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polygon points={points} fill="currentColor" />
    </svg>
  );
}

export function Receipt({
  claim,
  verification,
  currentHeadline,
  durationMs,
  cashierLabel = "Deterministic",
  onBreakDownBy,
  actionSlot,
  compact = false,
}: ReceiptProps) {
  const [receiptNo, setReceiptNo] = useState<string>("--------");
  const paperRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    void computeReceiptNumber(verification.sql, claim.claimedValue).then((hash) => {
      if (active) setReceiptNo(hash);
    });
    return () => {
      active = false;
    };
  }, [verification.sql, claim.claimedValue]);

  function handlePointerMove(e: React.PointerEvent<HTMLElement>) {
    if (compact || e.pointerType !== "mouse") return;
    const el = paperRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = el.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    el.style.setProperty("--rx", `${(-ny * 3.5).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${(nx * 4.5).toFixed(2)}deg`);
  }

  function handlePointerLeave() {
    const el = paperRef.current;
    if (!el) return;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
  }

  const statusLabel = getResultStatusLabel(verification.issues);
  const isRejected = statusLabel === "Rejected";
  const isCaveat = statusLabel === "Verified with caveats";
  const hasL1OrL2Error = verification.issues.some(
    (i) => i.severity === "error" && (i.layer === 1 || i.layer === 2),
  );
  const ungroundedTokens = extractUngroundedTokens(verification.issues);
  const stampSymbol = isRejected ? "✗" : isCaveat ? "⚠" : "✓";
  const stampClass = isRejected
    ? "receipt-stamp--rejected"
    : isCaveat
      ? "receipt-stamp--caveat"
      : "receipt-stamp--verified";

  const l1 = layerStatus(verification.issues, 1);
  const l2 = layerStatus(verification.issues, 2);
  const l3 = layerStatus(verification.issues, 3);

  const layers = [
    { label: "L1 execution", state: l1 },
    { label: "L2 methodology", state: l2 },
    { label: "L3 grounding", state: l3 },
  ] as const;

  const claimedFormatted = formatClaimValue(claim.claimedValue, claim.unit);
  const correctedFormatted =
    verification.correctedValue !== undefined
      ? formatClaimValue(verification.correctedValue, claim.unit)
      : null;

  return (
    <div className={`printer-unit ${compact ? "printer-unit--pinned" : ""}`}>
      {!compact && (
        <div className="printer-slot" aria-hidden="true">
          <div className="printer-slot-head">
            <span className="printer-slot-label">THERMAL AUDIT PRINTER · PIT WALL</span>
            <span
              className={`printer-led ${isRejected ? "printer-led--err" : isCaveat ? "printer-led--warn" : "printer-led--ok"}`}
            />
          </div>
          <div className="printer-slot-mouth" />
        </div>
      )}

      <article
        ref={paperRef}
        className={`receipt-paper ${compact ? "receipt-paper--pinned" : ""}`}
        data-testid="receipt-card"
        aria-label={`Receipt #${receiptNo}: ${statusLabel}`}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        {compact && <SerratedEdge position="top" />}

        <div className="receipt-inner">
          <header className="receipt-head">
            <span className="receipt-shop">PIT WALL TELEMETRY · RECEIPT</span>
            <span className="receipt-meta tabular" data-testid="receipt-number">
              #{receiptNo}
              {durationMs !== undefined ? ` · ${durationMs.toFixed(1)}ms` : ""}
            </span>
          </header>

          <div className="receipt-divider" aria-hidden="true" />

          <div className="receipt-body">
            <p className="receipt-title">{claim.title}</p>
            <p className="receipt-prose">{renderAnnotatedProse(claim.prose, ungroundedTokens)}</p>

            <div className="receipt-value-row tabular">
              {hasL1OrL2Error ? (
                <>
                  <span className="receipt-value receipt-value--rejected" data-testid="primary-kpi">
                    {claimedFormatted}
                  </span>
                  {correctedFormatted !== null && (
                    <span className="receipt-actual" data-testid="receipt-corrected-value">
                      Correct: {correctedFormatted}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="receipt-value" data-testid="primary-kpi">
                    {currentHeadline ?? claimedFormatted}
                  </span>
                  {currentHeadline && (
                    <span
                      className={`receipt-delta ${claim.claimedValue < 0 ? "delta-text--up" : "delta-text--down"}`}
                      data-testid="primary-delta"
                    >
                      {claimedFormatted}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="receipt-divider" aria-hidden="true" />

          <div
            key={`${claim.id}-${verification.status}`}
            className="sector-strip"
            aria-hidden="true"
          >
            <span className={`sector-cell sector-cell--${l1.tone}`}>
              <span>S1 · L1</span>
              <span>{l1.symbol}</span>
            </span>
            <span className={`sector-cell sector-cell--${l2.tone}`}>
              <span>S2 · L2</span>
              <span>{l2.symbol}</span>
            </span>
            <span className={`sector-cell sector-cell--${l3.tone}`}>
              <span>S3 · L3</span>
              <span>{l3.symbol}</span>
            </span>
          </div>

          <ul className="receipt-layers" aria-label="Verification layers">
            {layers.map(({ label, state }) => (
              <li key={label} className={`receipt-layer receipt-layer--${state.tone}`}>
                <span>
                  <span aria-hidden="true">{state.symbol}</span> {label}
                </span>
                <span className="receipt-layer-code">
                  {state.codes.length > 0 ? state.codes.join(", ") : "PASS"}
                </span>
              </li>
            ))}
          </ul>

          <div className="receipt-divider" aria-hidden="true" />

          <div className="receipt-footer-row">
            <div
              className={`receipt-stamp ${stampClass}`}
              role={compact ? undefined : "status"}
              aria-live={compact ? undefined : "polite"}
              aria-atomic={compact ? undefined : true}
              data-testid="receipt-stamp"
            >
              <span aria-hidden="true">{stampSymbol}</span> {statusLabel.toUpperCase()}
            </div>
            {actionSlot}
          </div>

          {verification.issues.length > 0 && (
            <div className="receipt-notes">
              {verification.issues.map((issue) => {
                const simpsonDim = extractSimpsonDimension(issue);
                return (
                  <div key={`${issue.code}-${issue.message}`} className="receipt-note">
                    <p className="receipt-note-text">
                      <strong>{issue.code}:</strong> {issue.message}
                    </p>
                    {simpsonDim && onBreakDownBy && (
                      <button
                        type="button"
                        className="btn receipt-note-btn"
                        onClick={() => onBreakDownBy(simpsonDim)}
                      >
                        Break down by {simpsonDim.replaceAll("_", " ")} →
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <footer className="receipt-footnote">
            Cashier: {cashierLabel} · Audited: DuckDB-WASM · Data: OpenF1 2023–25 (CC BY-NC-SA 4.0)
          </footer>
        </div>

        <SerratedEdge position="bottom" />
      </article>
    </div>
  );
}
