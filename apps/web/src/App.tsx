import {
  type BrowserDuckDbSession,
  buildClaimFromResult,
  buildLiarTraps,
  compileSourceRowsSql,
  DEFAULT_DEMO_QUESTION,
  deserializeQueryStateFromParams,
  type GroupByDimension,
  type InitResponsePayload,
  type LiarTrapFixture,
  lintAstMethodology,
  parseNaturalLanguageToAst,
  type QueryAST,
  type QueryExecutionResult,
  type SqlRow,
  type StructuredClaim,
  serializeQueryStateToParams,
  type UrlSurfaceMode,
  type VerificationIssue,
  type VerificationResult,
  verifyClaim,
} from "@receipts/engine";
import { useCallback, useEffect, useRef, useState } from "react";
import { InspectorPanel } from "./components/InspectorPanel.js";
import { LiarModePanel } from "./components/LiarModePanel.js";
import { PinnedBoard } from "./components/PinnedBoard.js";
import { QuerySentence } from "./components/QuerySentence.js";
import { ResultsView } from "./components/ResultsView.js";
import { getBrowserDuckDbSession } from "./duckdb.js";
import { formatMetricValue, toFiniteNumber } from "./format.js";
import {
  addPinnedReceipt,
  loadPinnedReceipts,
  type PinnedReceiptItem,
  removePinnedReceipt,
  savePinnedReceipts,
} from "./pinned.js";

const PRESET_QUESTIONS = [
  DEFAULT_DEMO_QUESTION,
  "Compare desktop vs mobile conversion in Germany",
  "Checkout conversion by market vs previous 30 days",
  "Revenue by product line",
] as const;

function getInitialState(): { ast: QueryAST; surface: UrlSurfaceMode; question: string } {
  const fromUrl = deserializeQueryStateFromParams(new URLSearchParams(window.location.search));
  if (fromUrl) {
    return {
      ast: fromUrl.ast,
      surface: fromUrl.surface,
      question: fromUrl.question ?? DEFAULT_DEMO_QUESTION,
    };
  }
  const parsed = parseNaturalLanguageToAst(DEFAULT_DEMO_QUESTION);
  if (!parsed.ok) {
    throw new Error("Default demo question failed to parse");
  }
  return {
    ast: parsed.ast,
    surface: "receipt",
    question: DEFAULT_DEMO_QUESTION,
  };
}

export function App() {
  const initial = useRef(getInitialState());
  const [ast, setAst] = useState<QueryAST>(initial.current.ast);
  const [surface, setSurface] = useState<UrlSurfaceMode>(initial.current.surface);
  const [question, setQuestion] = useState<string>(initial.current.question);
  const [nlNotice, setNlNotice] = useState<string | null>(null);
  const [nlWarning, setNlWarning] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(
    () => typeof window === "undefined" || window.innerWidth > 640,
  );
  const [copyLinkStatus, setCopyLinkStatus] = useState<"idle" | "copied" | "failed">("idle");

  const [session, setSession] = useState<BrowserDuckDbSession | null>(null);
  const [initInfo, setInitInfo] = useState<InitResponsePayload | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [result, setResult] = useState<QueryExecutionResult | null>(null);
  const [sourceRows, setSourceRows] = useState<SqlRow[]>([]);
  const [sourceRowsDurationMs, setSourceRowsDurationMs] = useState<number | null>(null);
  const [issues, setIssues] = useState<VerificationIssue[]>([]);
  const [activeClaim, setActiveClaim] = useState<StructuredClaim | null>(null);
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [pinnedReceipts, setPinnedReceipts] = useState<PinnedReceiptItem[]>(() =>
    loadPinnedReceipts(),
  );
  const [liarMode, setLiarMode] = useState<boolean>(false);
  const [liarTraps, setLiarTraps] = useState<LiarTrapFixture[]>([]);
  const [liarIndex, setLiarIndex] = useState<number>(0);
  const [liarVerification, setLiarVerification] = useState<VerificationResult | null>(null);
  const [liarResult, setLiarResult] = useState<QueryExecutionResult | null>(null);
  const [liarRevealed, setLiarRevealed] = useState<boolean>(false);
  const [queryLoading, setQueryLoading] = useState<boolean>(true);

  const promptInputRef = useRef<HTMLInputElement>(null);

  // Sync surface attribute for @receipts/tokens CSS variables
  useEffect(() => {
    document.documentElement.setAttribute("data-surface", surface);
  }, [surface]);

  // Sync URL query params for instant sharing
  useEffect(() => {
    const params = serializeQueryStateToParams(ast, { surface, question });
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, "", nextUrl);
  }, [ast, surface, question]);

  // Persist pinned receipts to localStorage
  useEffect(() => {
    savePinnedReceipts(pinnedReceipts);
  }, [pinnedReceipts]);

  const activeLiarTrap = liarTraps[liarIndex] ?? null;

  // Build deterministic Liar Mode traps when entering Liar Mode
  useEffect(() => {
    if (!liarMode || !session || liarTraps.length > 0) return;
    let cancelled = false;
    void buildLiarTraps(session).then((traps) => {
      if (!cancelled) setLiarTraps(traps);
    });
    return () => {
      cancelled = true;
    };
  }, [liarMode, session, liarTraps.length]);

  // Verify the active Liar Mode trap and sync Inspector rows
  useEffect(() => {
    if (!liarMode || !session || !activeLiarTrap) return;
    let cancelled = false;
    void Promise.all([
      verifyClaim(activeLiarTrap.claim, session),
      session.queryAst(activeLiarTrap.claim.ast),
      session.querySql(compileSourceRowsSql(activeLiarTrap.claim.ast, 25)),
    ]).then(([verif, trapResult, sample]) => {
      if (cancelled) return;
      setLiarVerification(verif);
      setLiarResult(trapResult);
      setSourceRows(sample.rows);
      setSourceRowsDurationMs(sample.durationMs);
    });
    return () => {
      cancelled = true;
    };
  }, [liarMode, session, activeLiarTrap]);

  const handlePinCurrentReceipt = useCallback(() => {
    if (liarMode) {
      if (!activeLiarTrap || !liarVerification) return;
      const item: PinnedReceiptItem = {
        pinId: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        pinnedAt: new Date().toISOString(),
        claim: activeLiarTrap.claim,
        verification: liarVerification,
        cashierLabel: "Liar Analyst",
      };
      setPinnedReceipts((prev) => addPinnedReceipt(prev, item));
      return;
    }

    if (!activeClaim || !verification || !result) return;
    const firstRow = result.rows[0];
    const currentHeadline =
      ast.comparisonWindow && firstRow
        ? formatMetricValue(toFiniteNumber(firstRow["current_value"]), ast.metric)
        : undefined;

    const item: PinnedReceiptItem = {
      pinId: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      pinnedAt: new Date().toISOString(),
      claim: activeClaim,
      verification,
      ...(currentHeadline ? { currentHeadline } : {}),
    };
    setPinnedReceipts((prev) => addPinnedReceipt(prev, item));
  }, [liarMode, activeLiarTrap, liarVerification, activeClaim, verification, result, ast]);

  function handleRemovePinned(pinId: string) {
    setPinnedReceipts((prev) => removePinnedReceipt(prev, pinId));
  }

  // Keyboard shortcuts: `/` to focus NL prompt, `P` to tear & pin active receipt
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? document.activeElement?.tagName ?? "";
      const isEditing =
        tag === "INPUT" ||
        tag === "SELECT" ||
        tag === "TEXTAREA" ||
        Boolean(target?.isContentEditable);

      if (isEditing || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "/") {
        e.preventDefault();
        promptInputRef.current?.focus();
      } else if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        handlePinCurrentReceipt();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handlePinCurrentReceipt]);

  // Boot local DuckDB-WASM once
  useEffect(() => {
    let active = true;
    getBrowserDuckDbSession()
      .then((duckSession) => {
        if (!active) return;
        setSession(duckSession);
        setInitInfo(duckSession.initInfo);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setEngineError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  // Execute AST + Layer-2 lint + Simpson check + source rows sample
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    setQueryLoading(true);
    setEngineError(null);

    async function run() {
      if (!session) return;
      try {
        const [mainRes, sampleRes] = await Promise.all([
          session.queryAst(ast),
          session.querySql(compileSourceRowsSql(ast, 25)),
        ]);

        let nextClaim: StructuredClaim | null = null;
        let nextVerification: VerificationResult | null = null;
        let nextIssues: VerificationIssue[] = [];

        if (ast.groupBy.length === 0) {
          nextClaim = buildClaimFromResult(ast, mainRes);
          if (nextClaim) {
            nextVerification = await verifyClaim(nextClaim, session);
            nextIssues = [...nextVerification.issues];
          } else {
            nextIssues = lintAstMethodology(ast);
          }
        } else {
          nextIssues = lintAstMethodology(ast);
        }

        if (cancelled) return;
        setResult(mainRes);
        setSourceRows(sampleRes.rows);
        setSourceRowsDurationMs(sampleRes.durationMs);
        setActiveClaim(nextClaim);
        setVerification(nextVerification);
        setIssues(nextIssues);
      } catch (err: unknown) {
        if (cancelled) return;
        setEngineError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setQueryLoading(false);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [session, ast]);

  function handleAskSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseNaturalLanguageToAst(question);
    if (!parsed.ok) {
      setNlWarning(null);
      setNlNotice(parsed.reason);
      return;
    }
    setNlNotice(null);
    setNlWarning(parsed.warning ?? null);
    setAst(parsed.ast);
  }

  function handlePresetClick(preset: string) {
    setQuestion(preset);
    const parsed = parseNaturalLanguageToAst(preset);
    if (!parsed.ok) {
      setNlWarning(null);
      setNlNotice(parsed.reason);
      return;
    }
    setNlNotice(null);
    setNlWarning(parsed.warning ?? null);
    setAst(parsed.ast);
  }

  function handleBreakDownBy(dimension: GroupByDimension) {
    setAst((prev) => ({ ...prev, groupBy: [dimension] }));
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyLinkStatus("copied");
    } catch {
      setCopyLinkStatus("failed");
    }
    setTimeout(() => setCopyLinkStatus("idle"), 2000);
  }

  return (
    <div className="app-shell">
      <a href="#results" className="skip-link">
        Skip to results
      </a>
      <header className="topbar">
        <div className="brand">
          <span className="brand-name">receipts</span>
          <span className="brand-shop">Socarrat &amp; Co. · EU Checkout Analytics</span>
        </div>

        <div className="topbar-controls">
          <span className="engine-pill tabular" data-testid="engine-status">
            <span className={`status-dot ${initInfo ? "" : "status-dot--loading"}`} />
            {initInfo
              ? `${initInfo.totalRows.toLocaleString("en-US")} rows · local WASM · ${initInfo.loadDurationMs.toFixed(0)} ms`
              : "Loading DuckDB-WASM…"}
          </span>

          <fieldset className="segmented" aria-label="Surface density">
            <button
              type="button"
              aria-pressed={surface === "receipt"}
              onClick={() => setSurface("receipt")}
            >
              Editorial
            </button>
            <button
              type="button"
              aria-pressed={surface === "compact"}
              onClick={() => setSurface("compact")}
            >
              Compact
            </button>
          </fieldset>

          <button
            type="button"
            className={`btn ${liarMode ? "btn--liar-active" : ""}`}
            aria-pressed={liarMode}
            data-testid="liar-mode-toggle"
            onClick={() => {
              setLiarMode((v) => !v);
              setLiarRevealed(false);
            }}
          >
            Liar Mode {liarMode ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            className="btn"
            aria-pressed={inspectorOpen}
            onClick={() => setInspectorOpen((v) => !v)}
          >
            {inspectorOpen ? "Hide Inspector" : "Show Inspector"}
          </button>

          <button type="button" className="btn" onClick={() => void handleCopyLink()}>
            {copyLinkStatus === "copied"
              ? "Link copied"
              : copyLinkStatus === "failed"
                ? "Clipboard unavailable"
                : "Share URL"}
          </button>
        </div>
      </header>

      <main className={`workspace ${inspectorOpen ? "workspace--with-inspector" : ""}`}>
        <div className="main-column">
          {liarMode ? (
            <div id="results" tabIndex={-1}>
              <LiarModePanel
                trap={activeLiarTrap}
                verification={liarVerification}
                revealed={liarRevealed}
                onReveal={() => setLiarRevealed(true)}
                onNext={() => {
                  setLiarRevealed(false);
                  setLiarIndex((i) => (liarTraps.length > 0 ? (i + 1) % liarTraps.length : 0));
                }}
                onPin={handlePinCurrentReceipt}
              />
            </div>
          ) : (
            <>
              <section className="card" aria-label="Natural language query">
                <p className="card-label">
                  Ask Socarrat &amp; Co. (Deterministic NL → AST · press /)
                </p>
                <form className="nl-form" onSubmit={handleAskSubmit}>
                  <input
                    ref={promptInputRef}
                    type="text"
                    className="nl-input"
                    aria-label="Ask a question about Socarrat & Co. checkout data"
                    placeholder="e.g. Why did checkout conversion drop in Germany?"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                  />
                  <button type="submit" className="btn btn--primary">
                    Run query
                  </button>
                </form>
                <div className="nl-presets">
                  {PRESET_QUESTIONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="chip"
                      onClick={() => handlePresetClick(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                {nlNotice && (
                  <div
                    className="banner banner--warning"
                    role="status"
                    data-testid="nl-unrecognized"
                    style={{ marginTop: 12 }}
                  >
                    <div>
                      <p className="banner-title">QUERY NOT UNDERSTOOD</p>
                      <p className="banner-body">{nlNotice}</p>
                    </div>
                  </div>
                )}
                {nlWarning && (
                  <div
                    className="banner banner--warning"
                    role="status"
                    data-testid="nl-warning"
                    style={{ marginTop: 12 }}
                  >
                    <div>
                      <p className="banner-title">NOTE</p>
                      <p className="banner-body">{nlWarning}</p>
                    </div>
                  </div>
                )}
              </section>

              <QuerySentence
                ast={ast}
                onChange={(next) => {
                  setNlNotice(null);
                  setNlWarning(null);
                  setQuestion("");
                  setAst(next);
                }}
              />

              {!nlNotice && (
                <div id="results" tabIndex={-1}>
                  <ResultsView
                    ast={ast}
                    result={result}
                    claim={activeClaim}
                    verification={verification}
                    issues={issues}
                    loading={queryLoading}
                    error={engineError}
                    onBreakDownBy={handleBreakDownBy}
                    receiptActionSlot={
                      <button
                        type="button"
                        className="btn"
                        data-testid="tear-pin-btn"
                        onClick={handlePinCurrentReceipt}
                        title="Tear off and pin to evidence board (shortcut: P)"
                      >
                        Tear &amp; pin <kbd className="kbd">P</kbd>
                      </button>
                    }
                  />
                </div>
              )}
            </>
          )}

          <PinnedBoard items={pinnedReceipts} onRemove={handleRemovePinned} />

          <div className="mobile-inspector-toggle-wrap">
            <button
              type="button"
              className="btn mobile-inspector-toggle"
              data-testid="mobile-inspector-toggle"
              aria-expanded={inspectorOpen}
              onClick={() => setInspectorOpen((v) => !v)}
            >
              {inspectorOpen ? "Hide SQL & AST Inspector" : "Show SQL & AST Inspector"}
            </button>
          </div>
        </div>

        {inspectorOpen && (
          <InspectorPanel
            ast={liarMode && activeLiarTrap ? activeLiarTrap.claim.ast : ast}
            result={liarMode ? liarResult : result}
            sourceRows={sourceRows}
            sourceRowsDurationMs={sourceRowsDurationMs}
          />
        )}
      </main>
    </div>
  );
}
