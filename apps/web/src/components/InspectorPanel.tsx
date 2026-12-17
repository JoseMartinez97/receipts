import type { QueryAST, QueryExecutionResult, SqlRow } from "@receipts/engine";
import { useState } from "react";

type InspectorTab = "sql" | "ast" | "rows";

interface InspectorPanelProps {
  readonly ast: QueryAST;
  readonly result: QueryExecutionResult | null;
  readonly sourceRows: readonly SqlRow[];
  readonly sourceRowsDurationMs: number | null;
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
              <span>{result ? `${result.durationMs.toFixed(1)} ms` : "—"}</span>
            </div>
            <pre className="code-block" data-testid="inspector-sql">
              {sql}
            </pre>
          </>
        )}

        {tab === "ast" && (
          <>
            <div className="inspector-meta">
              <span>Validated QueryAST (Zod discriminated union)</span>
            </div>
            <pre className="code-block" data-testid="inspector-ast">
              {JSON.stringify(ast, null, 2)}
            </pre>
          </>
        )}

        {tab === "rows" && (
          <>
            <div className="inspector-meta tabular">
              <span>Latest 25 matching rows from checkout_sessions</span>
              <span>
                {sourceRowsDurationMs !== null ? `${sourceRowsDurationMs.toFixed(1)} ms` : "—"}
              </span>
            </div>
            <div className="table-wrap">
              <table className="data-table" data-testid="inspector-source-rows">
                <thead>
                  <tr>
                    <th scope="col">session_id</th>
                    <th scope="col">date</th>
                    <th scope="col">market</th>
                    <th scope="col">device</th>
                    <th scope="col">product</th>
                    <th scope="col" className="num">
                      order
                    </th>
                    <th scope="col" className="num">
                      EUR
                    </th>
                  </tr>
                </thead>
                <tbody className="tabular mono">
                  {sourceRows.map((row) => (
                    <tr key={String(row["session_id"])}>
                      <td>{String(row["session_id"])}</td>
                      <td>{String(row["event_date"])}</td>
                      <td>{String(row["market"])}</td>
                      <td>{String(row["device"])}</td>
                      <td>{String(row["product_line"])}</td>
                      <td className="num">{row["completed_order"] === 1 ? "yes" : "no"}</td>
                      <td className="num">{Number(row["order_value_eur"] ?? 0).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
