import type { QueryAST } from "./ast/schema.js";
import { createNodeDuckDbSession } from "./worker/node-executor.js";

async function runBench() {
  const session = await createNodeDuckDbSession();
  const { cleanLaps, resultsRows, loadDurationMs } = session.initInfo;

  const queries: Array<{ name: string; ast: QueryAST }> = [
    {
      name: "2023 Dutch GP LAW vs TSU weighted pace",
      ast: {
        metric: "avg_lap_time",
        method: "weighted",
        window: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
        filters: [{ field: "driver_code", op: "eq", value: "LAW" }],
        comparisonFilters: [{ field: "driver_code", op: "eq", value: "TSU" }],
        groupBy: [],
      },
    },
    {
      name: "2023 Dutch GP LAW vs TSU by compound (Simpson check)",
      ast: {
        metric: "avg_lap_time",
        method: "weighted",
        window: { kind: "rounds", season: 2023, fromRound: 13, toRound: 13 },
        filters: [{ field: "driver_code", op: "eq", value: "LAW" }],
        comparisonFilters: [{ field: "driver_code", op: "eq", value: "TSU" }],
        groupBy: ["compound"],
      },
    },
    {
      name: "2025 Championship points breakdown by driver",
      ast: {
        metric: "points_total",
        method: "sum",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
        filters: [],
        groupBy: ["driver_code"],
        orderBy: "value_desc",
      },
    },
    {
      name: "2025 Bortoleto anti-pattern avg_of_race_means CTE",
      ast: {
        metric: "avg_lap_time",
        method: "avg_of_race_means",
        window: { kind: "rounds", season: 2025, fromRound: 1, toRound: 24 },
        filters: [{ field: "driver_code", op: "eq", value: "BOR" }],
        groupBy: [],
      },
    },
  ];

  const iterations = 15;
  console.log("\nF1 2023–2025 Telemetry DuckDB-WASM Benchmark");
  console.log(
    `Clean laps: ${cleanLaps.toLocaleString("en-US")} | Results: ${resultsRows.toLocaleString("en-US")} | Cold load: ${loadDurationMs} ms\n`,
  );

  for (const { name, ast } of queries) {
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
