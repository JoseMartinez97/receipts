import {
  type BrowserDuckDbSession,
  compileSourceRowsSql,
  DEFAULT_DEMO_QUESTION,
  deserializeQueryStateFromParams,
  detectSimpsonParadox,
  type FilterField,
  type GroupByDimension,
  type InitResponsePayload,
  lintAstMethodology,
  parseNaturalLanguageToAst,
  type QueryAST,
  type QueryExecutionResult,
  RATIO_METRICS,
  type SqlRow,
  serializeQueryStateToParams,
  type UrlSurfaceMode,
  type VerificationIssue,
} from "@receipts/engine";
import { useEffect, useRef, useState } from "react";
import { InspectorPanel } from "./components/InspectorPanel.js";
import { QuerySentence } from "./components/QuerySentence.js";
import { ResultsView } from "./components/ResultsView.js";
import { getBrowserDuckDbSession } from "./duckdb.js";
import { toFiniteNumber } from "./format.js";

const PRESET_QUESTIONS = [
  DEFAULT_DEMO_QUESTION,
  "Compare desktop vs mobile conversion in Germany",
  "Checkout conversion by market vs previous 30 days",
  "Revenue by product line",
] as const;

const SIMPSON_DIMENSIONS: readonly FilterField[] = ["device", "market", "product_line"];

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
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const [session, setSession] = useState<BrowserDuckDbSession | null>(null);
  const [initInfo, setInitInfo] = useState<InitResponsePayload | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const [result, setResult] = useState<QueryExecutionResult | null>(null);
  const [sourceRows, setSourceRows] = useState<SqlRow[]>([]);
  const [sourceRowsDurationMs, setSourceRowsDurationMs] = useState<number | null>(null);
  const [issues, setIssues] = useState<VerificationIssue[]>([]);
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

  // Keyboard shortcut `/` to focus NL prompt
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "SELECT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        promptInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

        const nextIssues: VerificationIssue[] = [...lintAstMethodology(ast)];

        // Check Simpson's paradox on scalar ratio comparisons for unfiltered dimensions
        if (
          ast.groupBy.length === 0 &&
          ast.comparisonWindow &&
          RATIO_METRICS.has(ast.metric) &&
          ast.method === "ratio_of_sums"
        ) {
          const aggDelta = toFiniteNumber(mainRes.rows[0]?.["delta_abs"]);
          if (aggDelta !== null) {
            for (const dim of SIMPSON_DIMENSIONS) {
              const pinned = ast.filters.some(
                (f) =>
                  f.field === dim && (f.op === "eq" || (f.op === "in" && f.values.length === 1)),
              );
              if (pinned) continue;
              const breakdown = await session.queryAst({ ...ast, groupBy: [dim] });
              const subgroups = breakdown.rows.flatMap((row) => {
                const delta = toFiniteNumber(row["delta_abs"]);
                return delta === null ? [] : [{ segment: String(row[dim]), deltaAbs: delta }];
              });
              const simpson = detectSimpsonParadox(aggDelta, subgroups);
              if (simpson) {
                nextIssues.push({
                  ...simpson,
                  message: `By ${dim}: ${simpson.message.charAt(0).toLowerCase()}${simpson.message.slice(1)}`,
                });
              }
            }
          }
        }

        if (cancelled) return;
        setResult(mainRes);
        setSourceRows(sampleRes.rows);
        setSourceRowsDurationMs(sampleRes.durationMs);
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
      setNlNotice(parsed.reason);
      return;
    }
    setNlNotice(null);
    setAst(parsed.ast);
  }

  function handlePresetClick(preset: string) {
    setQuestion(preset);
    const parsed = parseNaturalLanguageToAst(preset);
    if (!parsed.ok) {
      setNlNotice(parsed.reason);
      return;
    }
    setNlNotice(null);
    setAst(parsed.ast);
  }

  function handleBreakDownBy(dimension: GroupByDimension) {
    setAst((prev) => ({ ...prev, groupBy: [dimension] }));
  }

  async function handleCopyLink() {
    await navigator.clipboard.writeText(window.location.href);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1500);
  }

  return (
    <div className="app-shell">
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
            className="btn"
            aria-pressed={inspectorOpen}
            onClick={() => setInspectorOpen((v) => !v)}
          >
            {inspectorOpen ? "Hide Inspector" : "Show Inspector"}
          </button>

          <button type="button" className="btn" onClick={() => void handleCopyLink()}>
            {copiedLink ? "Link copied" : "Share URL"}
          </button>
        </div>
      </header>

      <main className={`workspace ${inspectorOpen ? "workspace--with-inspector" : ""}`}>
        <div className="main-column">
          <section className="card" aria-label="Natural language query">
            <p className="card-label">Ask Socarrat &amp; Co. (Deterministic NL → AST · press /)</p>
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
          </section>

          <QuerySentence
            ast={ast}
            onChange={(next) => {
              setNlNotice(null);
              setAst(next);
            }}
          />

          {!nlNotice && (
            <ResultsView
              ast={ast}
              result={result}
              issues={issues}
              loading={queryLoading}
              error={engineError}
              onBreakDownBy={handleBreakDownBy}
            />
          )}
        </div>

        {inspectorOpen && (
          <InspectorPanel
            ast={ast}
            result={result}
            sourceRows={sourceRows}
            sourceRowsDurationMs={sourceRowsDurationMs}
          />
        )}
      </main>
    </div>
  );
}
