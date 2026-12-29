import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { StructuredClaimInput, VerificationResult, ViolationCode } from "./verifier/schema.js";
import { verifyClaim } from "./verifier/verify.js";
import { createNodeDuckDbSession } from "./worker/node-executor.js";

interface EvalCase {
  readonly name: string;
  readonly category: "honest" | "trap" | "variant";
  readonly expectedStatus: VerificationResult["status"];
  readonly expectedCodes: readonly ViolationCode[];
  readonly claim: StructuredClaimInput;
}

export interface EvalRowSummary {
  readonly name: string;
  readonly expectedStatus: VerificationResult["status"];
  readonly expectedCodes: readonly string[];
  readonly actualStatus: VerificationResult["status"];
  readonly actualCodes: readonly string[];
  readonly ok: boolean;
}

const MAX_INLINE_CELL = 42;

function formatCell(status: string, codes: readonly string[]): string {
  return codes.length > 0 ? `${status} [${codes.join(", ")}]` : status;
}

/**
 * Formats eval rows into a dynamically-sized table that never truncates
 * violation codes. When a cell exceeds `MAX_INLINE_CELL`, the status stays
 * in the main row and the full codes print on an indented line underneath.
 */
export function formatEvalTable(rows: readonly EvalRowSummary[]): string {
  const prepared = rows.map((r) => {
    const expFull = formatCell(r.expectedStatus, r.expectedCodes);
    const actFull = formatCell(r.actualStatus, r.actualCodes);
    const wrapCodes = expFull.length > MAX_INLINE_CELL || actFull.length > MAX_INLINE_CELL;
    return {
      ...r,
      expCell: wrapCodes ? `${r.expectedStatus} (${r.expectedCodes.length} codes)` : expFull,
      actCell: wrapCodes ? `${r.actualStatus} (${r.actualCodes.length} codes)` : actFull,
      wrapCodes,
    };
  });

  const nameW = Math.max("Case".length, ...prepared.map((r) => r.name.length));
  const expW = Math.max("Expected".length, ...prepared.map((r) => r.expCell.length));
  const actW = Math.max("Actual".length, ...prepared.map((r) => r.actCell.length));

  const lines: string[] = [
    `${"Case".padEnd(nameW)} | ${"Expected".padEnd(expW)} | ${"Actual".padEnd(actW)} | Result`,
    `${"-".repeat(nameW)}-+-${"-".repeat(expW)}-+-${"-".repeat(actW)}-+-------`,
  ];

  for (const r of prepared) {
    lines.push(
      `${r.name.padEnd(nameW)} | ${r.expCell.padEnd(expW)} | ${r.actCell.padEnd(actW)} | ${r.ok ? "✓" : "✗"}`,
    );
    if (r.wrapCodes) {
      lines.push(`  expected: [${r.expectedCodes.join(", ")}]`);
      lines.push(`  actual:   [${r.actualCodes.join(", ")}]`);
    }
  }

  return lines.join("\n");
}

async function runEvals() {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const casesPath = path.resolve(dir, "../evals/claims.json");
  const cases = JSON.parse(readFileSync(casesPath, "utf8")) as EvalCase[];

  const session = await createNodeDuckDbSession();
  const rows: EvalRowSummary[] = [];

  for (const c of cases) {
    const res = await verifyClaim(c.claim, session);
    const actualCodes = [...new Set(res.issues.map((i) => i.code))].sort();
    const expectedCodes = [...new Set(c.expectedCodes)].sort();

    const statusOk = res.status === c.expectedStatus;
    const codesOk =
      actualCodes.length === expectedCodes.length &&
      actualCodes.every((code, idx) => code === expectedCodes[idx]);

    rows.push({
      name: c.name,
      expectedStatus: c.expectedStatus,
      expectedCodes,
      actualStatus: res.status,
      actualCodes,
      ok: statusOk && codesOk,
    });
  }

  session.close();

  const passed = rows.filter((r) => r.ok).length;
  const failed = rows.length - passed;

  console.log(`\nReceipts Verifier Evals (${rows.length} cases · DuckDB-WASM Node)\n`);
  console.log(formatEvalTable(rows));
  console.log(`\nSummary: ${passed}/${rows.length} passed, ${failed} failed.`);

  if (failed > 0) {
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runEvals().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
