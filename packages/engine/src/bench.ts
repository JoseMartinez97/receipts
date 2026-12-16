import type { QueryAST } from "./ast/schema.js";
import { DATASET_WINDOWS } from "./dataset/schema.js";
import { createNodeDuckDbSession } from "./worker/node-executor.js";

async function runBench() {
  const session = await createNodeDuckDbSession();
  const { totalRows, loadDurationMs, seed } = session.initInfo;

  const queries: Array<{ name: string; ast: QueryAST }> = [
    {
      name: "DE checkout conversion YoP (ratio_of_sums)",
      ast: {
        metric: "checkout_conversion",
        method: "ratio_of_sums",
        window: DATASET_WINDOWS.current,
        comparisonWindow: DATASET_WINDOWS.baseline,
        filters: [{ field: "market", op: "eq", value: "DE" }],
        groupBy: [],
      },
    },
    {
      name: "DE checkout conversion by device (Simpson check)",
      ast: {
        metric: "checkout_conversion",
        method: "ratio_of_sums",
        window: DATASET_WINDOWS.current,
        comparisonWindow: DATASET_WINDOWS.baseline,
        filters: [{ field: "market", op: "eq", value: "DE" }],
        groupBy: ["device"],
      },
    },
    {
      name: "All 10 EU markets checkout conversion breakdown",
      ast: {
        metric: "checkout_conversion",
        method: "ratio_of_sums",
        window: DATASET_WINDOWS.current,
        comparisonWindow: DATASET_WINDOWS.baseline,
        filters: [],
        groupBy: ["market"],
      },
    },
    {
      name: "DE anti-pattern avg_of_ratios (daily CTE)",
      ast: {
        metric: "checkout_conversion",
        method: "avg_of_ratios",
        window: DATASET_WINDOWS.current,
        filters: [{ field: "market", op: "eq", value: "DE" }],
        groupBy: [],
      },
    },
  ];

  const iterations = 15;
  console.log(`\nSocarrat & Co. DuckDB-WASM Benchmark (seed=${seed})`);
  console.log(
    `Dataset rows: ${totalRows.toLocaleString("en-US")} | Cold load: ${loadDurationMs} ms\n`,
  );

  for (const { name, ast } of queries) {
    // Warmup
    session.queryAst(ast);

    const timings: number[] = [];
    for (let i = 0; i < iterations; i++) {
      const res = session.queryAst(ast);
      timings.push(res.durationMs);
    }

    timings.sort((a, b) => a - b);
    const median = timings[Math.floor(timings.length / 2)] ?? 0;
    const p95 = timings[Math.min(timings.length - 1, Math.floor(timings.length * 0.95))] ?? 0;

    console.log(`- ${name}: median ${median.toFixed(2)} ms | p95 ${p95.toFixed(2)} ms`);
  }

  session.close();
}

runBench().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
