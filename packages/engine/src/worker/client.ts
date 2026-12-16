import type { QueryASTInput } from "../ast/schema.js";
import type {
  InitResponsePayload,
  QueryExecutionResult,
  WorkerRequest,
  WorkerResponse,
} from "./protocol.js";

export interface DuckDbWorkerClient {
  init(seed?: number): Promise<InitResponsePayload>;
  queryAst(ast: QueryASTInput): Promise<QueryExecutionResult>;
  querySql(sql: string): Promise<QueryExecutionResult>;
  dispose(): Promise<void>;
}

/**
 * Typed Promise-based RPC wrapper around the DuckDB-WASM Web Worker.
 */
export function createDuckDbWorkerClient(worker: Worker): DuckDbWorkerClient {
  let nextId = 1;
  const pending = new Map<
    string,
    { resolve: (value: WorkerResponse) => void; reject: (err: Error) => void }
  >();

  worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
    const response = event.data;
    const entry = pending.get(response.id);
    if (!entry) return;
    pending.delete(response.id);

    if (response.ok) {
      entry.resolve(response);
    } else {
      entry.reject(new Error(response.error));
    }
  });

  worker.addEventListener("error", (event: ErrorEvent) => {
    const err = new Error(event.message || "DuckDB Web Worker crashed");
    for (const entry of pending.values()) {
      entry.reject(err);
    }
    pending.clear();
  });

  function send(request: WorkerRequest): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      pending.set(request.id, { resolve, reject });
      worker.postMessage(request);
    });
  }

  return {
    async init(seed?: number): Promise<InitResponsePayload> {
      const id = `req_${nextId++}`;
      const req: WorkerRequest =
        seed === undefined ? { id, type: "init" } : { id, type: "init", seed };
      const res = await send(req);
      if (res.ok && res.type === "init") {
        return res.payload;
      }
      throw new Error("Unexpected response type for init");
    },

    async queryAst(ast: QueryASTInput): Promise<QueryExecutionResult> {
      const id = `req_${nextId++}`;
      const res = await send({ id, type: "query_ast", ast });
      if (res.ok && res.type === "query") {
        return res.payload;
      }
      throw new Error("Unexpected response type for query_ast");
    },

    async querySql(sql: string): Promise<QueryExecutionResult> {
      const id = `req_${nextId++}`;
      const res = await send({ id, type: "query_sql", sql });
      if (res.ok && res.type === "query") {
        return res.payload;
      }
      throw new Error("Unexpected response type for query_sql");
    },

    async dispose(): Promise<void> {
      const id = `req_${nextId++}`;
      await send({ id, type: "dispose" });
      worker.terminate();
    },
  };
}
