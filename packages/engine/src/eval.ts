import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { StructuredClaimInput, ViolationCode } from "./verifier/schema.js";
import { verifyClaim } from "./verifier/verify.js";
import { createNodeDuckDbSession } from "./worker/node-executor.js";

interface EvalCase {
  readonly name: string;
  readonly category: "honest" | "trap" | "variant";
  readonly expectedStatus: "verified" | "rejected";
  readonly expectedCodes: readonly ViolationCode[];
  readonly claim: StructuredClaimInput;
}

async function runEvals() {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const casesPath = path.resolve(dir, "../evals/claims.json");
  const cases = JSON.parse(readFileSync(casesPath, "utf8")) as EvalCase[];

  const session = await createNodeDuckDbSession();
  let passed = 0;
  let failed = 0;

  const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s.padEnd(n));

  console.log(`\nReceipts Verifier Evals (${cases.length} cases · DuckDB-WASM Node)\n`);
  console.log(`${pad("Case", 32)} | ${pad("Expected", 28)} | ${pad("Actual", 28)} | Result`);
  console.log(`${"-".repeat(32)}-+-${"-".repeat(28)}-+-${"-".repeat(28)}-+-------`);

  for (const c of cases) {
    const res = await verifyClaim(c.claim, session);
    const actualCodes = [...new Set(res.issues.map((i) => i.code))].sort();
    const expectedCodes = [...new Set(c.expectedCodes)].sort();

    const statusOk = res.status === c.expectedStatus;
    const codesOk =
      actualCodes.length === expectedCodes.length &&
      actualCodes.every((code, idx) => code === expectedCodes[idx]);
    const ok = statusOk && codesOk;

    if (ok) passed++;
    else failed++;

    const expectedLabel =
      expectedCodes.length > 0
        ? `${c.expectedStatus} [${expectedCodes.join(",")}]`
        : c.expectedStatus;
    const actualLabel =
      actualCodes.length > 0 ? `${res.status} [${actualCodes.join(",")}]` : res.status;

    console.log(
      `${pad(c.name, 30)} | ${pad(expectedLabel, 44)} | ${pad(actualLabel, 44)} | ${ok ? "✓" : "✗"}`,
    );
  }

  session.close();

  console.log(`\nSummary: ${passed}/${cases.length} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runEvals().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
