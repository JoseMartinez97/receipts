import {
  type AuditVerdictChoice,
  type BrowserDuckDbSession,
  buildClaimFromResult,
  buildDailyChallenge,
  buildLiarTraps,
  compileSourceRowsSql,
  type DailyChallengeRound,
  type DailyChallengeSet,
  DEFAULT_DEMO_QUESTION,
  deserializeQueryStateFromParams,
  findSimpsonParadoxes,
  type GroupByDimension,
  type InitResponsePayload,
  type LiarTrapFixture,
  lintAstMethodology,
  parseNaturalLanguageToAst,
  type QueryAST,
  type QueryExecutionResult,
  type RoundEvaluation,
  type SimpsonFinding,
  type SqlRow,
  type StructuredClaim,
  serializeQueryStateToParams,
  type UrlSurfaceMode,
  type VerificationIssue,
  type VerificationResult,
  verifyClaim,
} from "@receipts/engine";
import { useCallback, useEffect, useRef, useState } from "react";
import { DailyAuditPanel } from "./components/DailyAuditPanel.js";
import { InspectorPanel } from "./components/InspectorPanel.js";
import { LiarModePanel } from "./components/LiarModePanel.js";
import { PinnedBoard } from "./components/PinnedBoard.js";
import { QuerySentence } from "./components/QuerySentence.js";
import { ResultsView } from "./components/ResultsView.js";
import {
  type DailyProgressState,
  getTodayUtcDateKey,
  loadDailyProgress,
  saveDailyProgress,
} from "./daily-store.js";
import { getBrowserDuckDbSession } from "./duckdb.js";
import { formatMetricValue, toFiniteNumber } from "./format.js";
import {
  addPinnedReceipt,
  loadPinnedReceipts,
  type PinnedReceiptItem,
  removePinnedReceipt,
  savePinnedReceipts,
} from "./pinned.js";

type AppMode = "explorer" | "daily" | "liar";

const PRESET_QUESTIONS = [
  DEFAULT_DEMO_QUESTION,
  "Compare Stroll vs Alonso pace at 2024 British GP",
  "Bortoleto average lap time using avg of race means in 2025",
  "Compare Norris points in 2025 vs 2024",
  "Pit stop duration by team in 2025",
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
    throw new Error("Default F1 demo question failed to parse");
  }
  return {
    ast: parsed.ast,
    surface: "receipt",
    question: DEFAULT_DEMO_QUESTION,
  };
}

export function App() {
  const initial = useRef(getInitialState());
  const [mode, setMode] = useState<AppMode>("explorer");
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
  const [simpsonFindings, setSimpsonFindings] = useState<readonly SimpsonFinding[]>([]);
  const [pinnedReceipts, setPinnedReceipts] = useState<PinnedReceiptItem[]>(() =>
    loadPinnedReceipts(),
  );

  // Liar Mode state
  const [liarTraps, setLiarTraps] = useState<LiarTrapFixture[]>([]);
  const [liarIndex, setLiarIndex] = useState<number>(0);
  const [liarVerification, setLiarVerification] = useState<VerificationResult | null>(null);
  const [liarResult, setLiarResult] = useState<QueryExecutionResult | null>(null);
  const [liarSimpson, setLiarSimpson] = useState<readonly SimpsonFinding[]>([]);
  const [liarRevealed, setLiarRevealed] = useState<boolean>(false);

  // Daily Challenge state
  const [todayKey] = useState<string>(() => getTodayUtcDateKey());
  const [dailyVariant, setDailyVariant] = useState<number>(0);
  const [dailyChallenge, setDailyChallenge] = useState<DailyChallengeSet | null>(null);
  const [dailyRoundIdx, setDailyRoundIdx] = useState<number>(0);
  const [dailyVerifications, setDailyVerifications] = useState<Record<string, VerificationResult>>(
    {},
  );
  const [dailyResults, setDailyResults] = useState<Record<string, QueryExecutionResult>>({});
  const [dailySimpsons, setDailySimpsons] = useState<Record<string, readonly SimpsonFinding[]>>({});
  const [dailyProgress, setDailyProgress] = useState<DailyProgressState>(() =>
    loadDailyProgress(getTodayUtcDateKey()),
  );
  const [bonusProgress, setBonusProgress] = useState<DailyProgressState | null>(null);

  const [queryLoading, setQueryLoading] = useState<boolean>(true);
  const promptInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-surface", surface);
  }, [surface]);

  useEffect(() => {
    const params = serializeQueryStateToParams(ast, { surface, question });
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, "", nextUrl);
  }, [ast, surface, question]);

  useEffect(() => {
    savePinnedReceipts(pinnedReceipts);
  }, [pinnedReceipts]);

  useEffect(() => {
    saveDailyProgress(dailyProgress);
  }, [dailyProgress]);

  const activeLiarTrap = liarTraps[liarIndex] ?? null;
  const activeDailyRound = dailyChallenge?.rounds[dailyRoundIdx] ?? null;
  const activeDailyProgress = dailyVariant === 0 ? dailyProgress : (bonusProgress ?? dailyProgress);

  // Load Liar Mode showcase traps when entering Liar Mode
  useEffect(() => {
    if (mode !== "liar" || !session || liarTraps.length > 0) return;
    let cancelled = false;
    void buildLiarTraps(session).then((traps) => {
      if (!cancelled) setLiarTraps(traps);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, session, liarTraps.length]);

  // Verify active Liar Mode trap and sync Inspector
  useEffect(() => {
    if (mode !== "liar" || !session || !activeLiarTrap) return;
    let cancelled = false;
    void Promise.all([
      verifyClaim(activeLiarTrap.claim, session),
      session.queryAst(activeLiarTrap.claim.ast),
      session.querySql(compileSourceRowsSql(activeLiarTrap.claim.ast, 25)),
    ]).then(async ([verif, trapResult, sample]) => {
      const hasSimpson = verif.issues.some((i) => i.code === "SIMPSON_PARADOX");
      const findings = hasSimpson
        ? await findSimpsonParadoxes(activeLiarTrap.claim.ast, session, trapResult)
        : [];
      if (cancelled) return;
      setLiarVerification(verif);
      setLiarResult(trapResult);
      setLiarSimpson(findings);
      setSourceRows(sample.rows);
      setSourceRowsDurationMs(sample.durationMs);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, session, activeLiarTrap]);

  // Load Daily Challenge slate when entering Daily mode
  useEffect(() => {
    if (mode !== "daily" || !session) return;
    let cancelled = false;
    void buildDailyChallenge(session, todayKey, dailyVariant).then(async (challenge) => {
      if (cancelled) return;
      setDailyChallenge(challenge);
      const verifiedPairs = await Promise.all(
        challenge.rounds.map(async (r) => {
          const [verif, res] = await Promise.all([
            verifyClaim(r.claim, session),
            session.queryAst(r.claim.ast),
          ]);
          const hasSimpson = verif.issues.some((i) => i.code === "SIMPSON_PARADOX");
          const findings = hasSimpson ? await findSimpsonParadoxes(r.claim.ast, session, res) : [];
          return [r.roundId, verif, res, findings] as const;
        }),
      );
      if (cancelled) return;
      const verMap: Record<string, VerificationResult> = {};
      const resMap: Record<string, QueryExecutionResult> = {};
      const simMap: Record<string, readonly SimpsonFinding[]> = {};
      for (const [id, v, r, f] of verifiedPairs) {
        verMap[id] = v;
        resMap[id] = r;
        simMap[id] = f;
      }
      setDailyVerifications(verMap);
      setDailyResults(resMap);
      setDailySimpsons(simMap);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, session, todayKey, dailyVariant]);

  // Sync Inspector rows on Daily round switch
  useEffect(() => {
    if (mode !== "daily" || !session || !activeDailyRound) return;
    let cancelled = false;
    void session.querySql(compileSourceRowsSql(activeDailyRound.claim.ast, 25)).then((sample) => {
      if (cancelled) return;
      setSourceRows(sample.rows);
      setSourceRowsDurationMs(sample.durationMs);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, session, activeDailyRound]);

  const handlePinCurrentReceipt = useCallback(() => {
    if (mode === "liar") {
      if (!activeLiarTrap || !liarVerification) return;
      const item: PinnedReceiptItem = {
        pinId: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        pinnedAt: new Date().toISOString(),
        claim: activeLiarTrap.claim,
        verification: liarVerification,
        cashierLabel: "F1 Analyst",
      };
      setPinnedReceipts((prev) => addPinnedReceipt(prev, item));
      return;
    }

    if (mode === "daily") {
      if (!activeDailyRound) return;
      const ver = dailyVerifications[activeDailyRound.roundId];
      if (!ver || !activeDailyProgress.guesses[activeDailyRound.roundId]) return;
      const item: PinnedReceiptItem = {
        pinId: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        pinnedAt: new Date().toISOString(),
        claim: activeDailyRound.claim,
        verification: ver,
        cashierLabel: "F1 Analyst",
      };
      setPinnedReceipts((prev) => addPinnedReceipt(prev, item));
      return;
    }

    if (!activeClaim || !verification || !result) return;
    const firstRow = result.rows[0];
    const isComparison = Boolean(ast.comparisonWindow || ast.comparisonFilters);
    const currentHeadline =
      isComparison && firstRow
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
  }, [
    mode,
    activeLiarTrap,
    liarVerification,
    activeDailyRound,
    dailyVerifications,
    activeDailyProgress.guesses,
    activeClaim,
    verification,
    result,
    ast,
  ]);

  function handleRemovePinned(pinId: string) {
    setPinnedReceipts((prev) => removePinnedReceipt(prev, pinId));
  }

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

  // Execute Explorer QueryAST
  useEffect(() => {
    if (!session || mode !== "explorer") return;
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
        let nextSimpsons: readonly SimpsonFinding[] = [];

        if (ast.groupBy.length === 0) {
          nextClaim = buildClaimFromResult(ast, mainRes);
          if (nextClaim) {
            nextVerification = await verifyClaim(nextClaim, session);
            nextIssues = [...nextVerification.issues];
            if (nextIssues.some((i) => i.code === "SIMPSON_PARADOX")) {
              nextSimpsons = await findSimpsonParadoxes(ast, session, mainRes);
            }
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
        setSimpsonFindings(nextSimpsons);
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
  }, [session, ast, mode]);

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

  function switchMode(nextMode: AppMode) {
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => unknown;
    };
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof doc.startViewTransition === "function" && !reduceMotion) {
      doc.startViewTransition(() => {
        setMode(nextMode);
      });
      return;
    }
    setMode(nextMode);
  }

  function handleBreakDownBy(dimension: GroupByDimension) {
    setAst((prev) => ({ ...prev, groupBy: [dimension] }));
  }

  function handleDailyGuess(
    round: DailyChallengeRound,
    guess: AuditVerdictChoice,
    evaluation: RoundEvaluation,
  ) {
    const updateProgress = (prev: DailyProgressState): DailyProgressState => {
      const guesses = { ...prev.guesses, [round.roundId]: guess };
      const evaluations = { ...prev.evaluations, [round.roundId]: evaluation };
      const completedAll =
        dailyChallenge !== null && Object.keys(evaluations).length === dailyChallenge.rounds.length;
      const total = Object.values(evaluations).reduce((acc, ev) => acc + ev.scoreAwarded, 0);
      const bumpStreak =
        dailyVariant === 0 && completedAll && prev.lastCompletedDate !== todayKey
          ? prev.streak + 1
          : prev.streak;

      return {
        ...prev,
        guesses,
        evaluations,
        streak: bumpStreak,
        lastCompletedDate: dailyVariant === 0 && completedAll ? todayKey : prev.lastCompletedDate,
        bestScore: Math.max(prev.bestScore, total),
      };
    };

    if (dailyVariant === 0) {
      setDailyProgress(updateProgress);
    } else {
      setBonusProgress((prev) =>
        updateProgress(
          prev ?? {
            dateKey: `${todayKey}#b${dailyVariant}`,
            streak: dailyProgress.streak,
            lastCompletedDate: dailyProgress.lastCompletedDate,
            bestScore: 0,
            guesses: {},
            evaluations: {},
          },
        ),
      );
    }
  }

  function handlePlayBonus() {
    setDailyVariant((v) => v + 1);
    setDailyRoundIdx(0);
    setBonusProgress({
      dateKey: `${todayKey}#b${dailyVariant + 1}`,
      streak: dailyProgress.streak,
      lastCompletedDate: dailyProgress.lastCompletedDate,
      bestScore: 0,
      guesses: {},
      evaluations: {},
    });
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

  const inspectorAst =
    mode === "liar" && activeLiarTrap
      ? activeLiarTrap.claim.ast
      : mode === "daily" && activeDailyRound
        ? activeDailyRound.claim.ast
        : ast;

  const inspectorResult =
    mode === "liar"
      ? liarResult
      : mode === "daily" && activeDailyRound
        ? (dailyResults[activeDailyRound.roundId] ?? null)
        : result;

  const dailyDoneCount = dailyChallenge
    ? dailyChallenge.rounds.filter((r) => Boolean(activeDailyProgress.guesses[r.roundId])).length
    : Object.keys(dailyProgress.guesses).length;

  return (
    <div className="app-shell">
      <a href="#results" className="skip-link">
        Skip to results
      </a>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <span className="brand-slash" aria-hidden="true" />
            <span className="brand-name">receipts</span>
          </span>
          <span className="brand-shop">F1 Telemetry Audit · OpenF1 2023–25</span>
        </div>

        <div className="topbar-controls">
          <span className="engine-pill tabular" data-testid="engine-status">
            <span className={`status-dot ${initInfo ? "" : "status-dot--loading"}`} />
            {initInfo
              ? `${initInfo.cleanLaps.toLocaleString("en-US")} clean laps · local WASM · ${initInfo.loadDurationMs.toFixed(0)} ms`
              : "Loading DuckDB-WASM…"}
          </span>

          <fieldset className="segmented" aria-label="Workspace mode">
            <button
              type="button"
              aria-pressed={mode === "explorer"}
              data-testid="mode-explorer-btn"
              onClick={() => switchMode("explorer")}
            >
              Explorer
            </button>
            <button
              type="button"
              aria-pressed={mode === "daily"}
              data-testid="mode-daily-btn"
              onClick={() => switchMode("daily")}
            >
              Daily Audit ({dailyDoneCount}/5)
            </button>
            <button
              type="button"
              aria-pressed={mode === "liar"}
              data-testid="liar-mode-toggle"
              onClick={() => {
                switchMode(mode === "liar" ? "explorer" : "liar");
                setLiarRevealed(false);
              }}
            >
              Liar Mode
            </button>
          </fieldset>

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
          {mode === "daily" ? (
            <div id="results" tabIndex={-1}>
              <DailyAuditPanel
                challenge={dailyChallenge}
                progress={activeDailyProgress}
                activeIndex={dailyRoundIdx}
                verifications={dailyVerifications}
                results={dailyResults}
                simpsonByRound={dailySimpsons}
                onSelectRound={setDailyRoundIdx}
                onGuess={handleDailyGuess}
                onPinRound={(round, ver) => {
                  const item: PinnedReceiptItem = {
                    pinId: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    pinnedAt: new Date().toISOString(),
                    claim: round.claim,
                    verification: ver,
                    cashierLabel: "F1 Analyst",
                  };
                  setPinnedReceipts((prev) => addPinnedReceipt(prev, item));
                }}
                onPlayBonus={handlePlayBonus}
              />
            </div>
          ) : mode === "liar" ? (
            <div id="results" tabIndex={-1}>
              <LiarModePanel
                trap={activeLiarTrap}
                verification={liarVerification}
                result={liarResult}
                simpsonFindings={liarSimpson}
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
              <section className="card card--command" aria-label="Natural language query">
                <p className="card-label">Ask F1 Telemetry (Deterministic NL → AST · press /)</p>
                <form className="nl-form" onSubmit={handleAskSubmit}>
                  <input
                    ref={promptInputRef}
                    type="text"
                    className="nl-input"
                    aria-label="Ask a question about 2023–2025 F1 telemetry and results"
                    placeholder="e.g. Compare Lawson vs Tsunoda pace at 2023 Dutch GP"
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

              {!nlNotice && (
                <div id="results" tabIndex={-1}>
                  <ResultsView
                    ast={ast}
                    result={result}
                    claim={activeClaim}
                    verification={verification}
                    simpsonFindings={simpsonFindings}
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

              <QuerySentence
                ast={ast}
                onChange={(next) => {
                  setNlNotice(null);
                  setNlWarning(null);
                  setQuestion("");
                  setAst(next);
                }}
              />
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
            ast={inspectorAst}
            result={inspectorResult}
            sourceRows={sourceRows}
            sourceRowsDurationMs={sourceRowsDurationMs}
          />
        )}
      </main>
    </div>
  );
}
