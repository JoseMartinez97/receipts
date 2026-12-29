import type {
  ClaimUnit,
  GroupByDimension,
  StructuredClaim,
  VerificationIssue,
  VerificationResult,
} from "@receipts/engine";
import { useEffect, useState } from "react";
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
        className="monitor-prose-bad"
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

  useEffect(() => {
    let active = true;
    void computeReceiptNumber(verification.sql, claim.claimedValue).then((hash) => {
      if (active) setReceiptNo(hash);
    });
    return () => {
      active = false;
    };
  }, [verification.sql, claim.claimedValue]);

  const statusLabel = getResultStatusLabel(verification.issues);
  const isRejected = statusLabel === "Rejected";
  const isInconclusive = statusLabel === "Inconclusive";
  const isCaveat = isInconclusive || statusLabel === "Verified with caveats";
  const hasL1OrL2Error = verification.issues.some(
    (i) => i.severity === "error" && (i.layer === 1 || i.layer === 2),
  );
  const ungroundedTokens = extractUngroundedTokens(verification.issues);
  const stampSymbol = isRejected ? "✗" : isInconclusive ? "?" : isCaveat ? "⚠" : "✓";
  const toneMod = isRejected ? "rejected" : isCaveat ? "caveat" : "verified";

  const l1 = layerStatus(verification.issues, 1);
  const l2 = layerStatus(verification.issues, 2);
  const l3 = layerStatus(verification.issues, 3);

  const layers = [
    { sector: "S1", label: "Data Check", state: l1 },
    { sector: "S2", label: "Method Check", state: l2 },
    { sector: "S3", label: "Claim Text", state: l3 },
  ] as const;

  const claimedFormatted = formatClaimValue(claim.claimedValue, claim.unit);
  const correctedFormatted =
    verification.correctedValue !== undefined
      ? formatClaimValue(verification.correctedValue, claim.unit)
      : null;

  return (
    <article
      className={`telemetry-monitor telemetry-monitor--${toneMod} ${compact ? "telemetry-monitor--pinned" : ""}`}
      data-testid="receipt-card"
      aria-label={`Telemetry verdict #${receiptNo}: ${statusLabel}`}
    >
      <header className="monitor-head">
        <div className="monitor-head-left">
          <span className={`monitor-led monitor-led--${toneMod}`} aria-hidden="true" />
          <span className="monitor-channel">TELEMETRY VERDICT</span>
        </div>
        <span className="monitor-meta tabular" data-testid="receipt-number">
          #{receiptNo}
          {durationMs !== undefined ? ` · ${durationMs.toFixed(1)}ms` : ""}
        </span>
      </header>

      <div className="monitor-body">
        <p className="monitor-title">{claim.title}</p>

        <div className="monitor-kpi-row tabular">
          {hasL1OrL2Error ? (
            <>
              <span className="monitor-kpi receipt-value--rejected" data-testid="primary-kpi">
                {claimedFormatted}
              </span>
              {correctedFormatted !== null && (
                <span className="monitor-actual" data-testid="receipt-corrected-value">
                  Actual: {correctedFormatted}
                </span>
              )}
            </>
          ) : (
            <>
              <span className="monitor-kpi" data-testid="primary-kpi">
                {currentHeadline ?? claimedFormatted}
              </span>
              {currentHeadline && (
                <span
                  className={`monitor-delta ${claim.claimedValue < 0 ? "delta-text--up" : "delta-text--down"}`}
                  data-testid="primary-delta"
                >
                  {claimedFormatted}
                </span>
              )}
            </>
          )}
        </div>

        <p className="monitor-prose">{renderAnnotatedProse(claim.prose, ungroundedTokens)}</p>

        <ul
          key={`${claim.id}-${verification.status}`}
          className="monitor-sectors"
          aria-label="3-layer telemetry audit checks"
        >
          {layers.map(({ sector, label, state }) => (
            <li key={sector} className={`monitor-sector monitor-sector--${state.tone}`}>
              <div className="monitor-sector-top">
                <span className="monitor-sector-id">{sector}</span>
                <span className="monitor-sector-sym" aria-hidden="true">
                  {state.symbol}
                </span>
              </div>
              <span className="monitor-sector-label">{label}</span>
              <span className="monitor-sector-code">
                {state.codes.length > 0 ? state.codes[0] : "PASS"}
              </span>
            </li>
          ))}
        </ul>

        <div className="monitor-footer-row">
          <div
            className={`receipt-stamp receipt-stamp--${toneMod}`}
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
          <div className="monitor-notes">
            {verification.issues.map((issue) => {
              const simpsonDim = extractSimpsonDimension(issue);
              return (
                <div key={`${issue.code}-${issue.message}`} className="monitor-note">
                  <p className="monitor-note-text">
                    <strong>{issue.code}:</strong> {issue.message}
                  </p>
                  {simpsonDim && onBreakDownBy && (
                    <button
                      type="button"
                      className="btn monitor-note-btn"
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
      </div>

      <footer className="monitor-footnote">
        Source: {cashierLabel} · Audited locally in DuckDB-WASM · OpenF1 2023–25 (CC BY-NC-SA 4.0)
      </footer>
    </article>
  );
}
