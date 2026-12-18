import type { QueryAST, QueryExecutionResult, SqlRow } from "@receipts/engine";
import { useState } from "react";

type InspectorTab = "sql" | "ast" | "rows";

interface InspectorPanelProps {
  readonly ast: QueryAST;
  readonly result: QueryExecutionResult | null;
  readonly sourceRows: readonly SqlRow[];
  readonly sourceRowsDurationMs: number | null;
}

const SQL_TOKEN_RE =
  /('(?:''|[^'])*'|\b(?:WITH|SELECT|FROM|WHERE|AND|OR|AS|GROUP|BY|ORDER|ASC|DESC|LIMIT|CROSS|JOIN|LEFT|INNER|ON|IN|BETWEEN|CASE|WHEN|THEN|ELSE|END|AVG|SUM|COUNT|MIN|MAX|NULLIF|COALESCE|CAST|DOUBLE|INTEGER|ROUND|DISTINCT|IS|NOT|NULL)\b|\b\d+(?:\.\d+)?\b|--[^\n]*)/gi;

const SQL_KEYWORD_SET = new Set([
  "WITH",
  "SELECT",
  "FROM",
  "WHERE",
  "AND",
  "OR",
  "AS",
  "GROUP",
  "BY",
  "ORDER",
  "ASC",
  "DESC",
  "LIMIT",
  "CROSS",
  "JOIN",
  "LEFT",
  "INNER",
  "ON",
  "IN",
  "BETWEEN",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "DISTINCT",
  "IS",
  "NOT",
  "NULL",
]);

const SQL_FUNC_SET = new Set([
  "AVG",
  "SUM",
  "COUNT",
  "MIN",
  "MAX",
  "NULLIF",
  "COALESCE",
  "CAST",
  "ROUND",
  "DOUBLE",
  "INTEGER",
]);

function highlightSqlLine(line: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  for (const match of line.matchAll(SQL_TOKEN_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      parts.push(line.slice(lastIndex, idx));
    }
    const token = match[0];
    let cls = "sql-tok";
    if (token.startsWith("--")) {
      cls = "sql-tok--comment";
    } else if (token.startsWith("'")) {
      cls = "sql-tok--str";
    } else if (/^\d/.test(token)) {
      cls = "sql-tok--num";
    } else if (SQL_FUNC_SET.has(token.toUpperCase())) {
      cls = "sql-tok--fn";
    } else if (SQL_KEYWORD_SET.has(token.toUpperCase())) {
      cls = "sql-tok--kw";
    }
    parts.push(
      <span key={`${idx}-${token}`} className={cls}>
        {token}
      </span>,
    );
    lastIndex = idx + token.length;
  }
  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts.length > 0 ? parts : "\u00A0";
}

export function InspectorPanel({
  ast,
  result,
  sourceRows,
  sourceRowsDurationMs,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>("sql");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  const sql = result?.sql ?? "-- Waiting for DuckDB-WASM…";
  const sqlLines = sql.split("\n");
  const rowCols = sourceRows[0] ? Object.keys(sourceRows[0]) : [];
  const latencyMs = result?.durationMs ?? null;
  const latencyPct = latencyMs !== null ? Math.min(100, Math.max(8, (latencyMs / 80) * 100)) : 0;

  async function handleCopySql() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.sql);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
    setTimeout(() => setCopyStatus("idle"), 2000);
  }

  return (
    <aside className="inspector" aria-label="Query inspector">
      <div className="inspector-header">
        <div className="inspector-tabs" role="tablist" aria-label="Inspector views">
          <button
            type="button"
            role="tab"
            className="inspector-tab"
            aria-selected={tab === "sql"}
            onClick={() => setTab("sql")}
          >
            SQL
          </button>
          <button
            type="button"
            role="tab"
            className="inspector-tab"
            aria-selected={tab === "ast"}
            onClick={() => setTab("ast")}
          >
            AST
          </button>
          <button
            type="button"
            role="tab"
            className="inspector-tab"
            aria-selected={tab === "rows"}
            onClick={() => setTab("rows")}
          >
            Source Rows ({sourceRows.length})
          </button>
        </div>

        {tab === "sql" && (
          <button type="button" className="btn" onClick={() => void handleCopySql()}>
            {copyStatus === "copied"
              ? "Copied"
              : copyStatus === "failed"
                ? "Copy failed"
                : "Copy SQL"}
          </button>
        )}
      </div>

      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable tabpanel needs keyboard focus access (WCAG 2.1.1) */}
      <div className="inspector-body" role="tabpanel" tabIndex={0}>
        {tab === "sql" && (
          <>
            <div className="inspector-meta tabular">
              <span>DuckDB SQL (compiled from QueryAST)</span>
              <span>{latencyMs !== null ? `${latencyMs.toFixed(1)} ms` : "—"}</span>
            </div>
            <div className="latency-meter" aria-hidden="true">
              <div className="latency-meter-fill" style={{ width: `${latencyPct}%` }} />
            </div>
            <pre className="code-block code-block--sql" data-testid="inspector-sql">
              {sqlLines.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: SQL line order is deterministic from compiled query
                <span key={i} className="sql-line">
                  <span className="sql-ln tabular" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="sql-code">{highlightSqlLine(line)}</span>
                  {i < sqlLines.length - 1 ? "\n" : ""}
                </span>
              ))}
            </pre>
          </>
        )}

        {tab === "ast" && (
          <>
            <div className="inspector-meta">
              <span>Validated F1 QueryAST (Zod discriminated union)</span>
            </div>
            <pre className="code-block" data-testid="inspector-ast">
              {JSON.stringify(ast, null, 2)}
            </pre>
          </>
        )}

        {tab === "rows" && (
          <>
            <div className="inspector-meta tabular">
              <span>Sample matching OpenF1 telemetry/result rows</span>
              <span>
                {sourceRowsDurationMs !== null ? `${sourceRowsDurationMs.toFixed(1)} ms` : "—"}
              </span>
            </div>
            {rowCols.length > 0 ? (
              <div className="table-wrap">
                <table className="data-table" data-testid="inspector-source-rows">
                  <thead>
                    <tr>
                      {rowCols.map((col) => (
                        <th key={col} scope="col">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    {sourceRows.map((row) => {
                      const rowKey = rowCols.map((c) => `${c}:${String(row[c] ?? "")}`).join("|");
                      return (
                        <tr key={rowKey}>
                          {rowCols.map((col) => (
                            <td key={col}>{row[col] === null ? "—" : String(row[col])}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="banner-body">No matching rows found.</p>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
