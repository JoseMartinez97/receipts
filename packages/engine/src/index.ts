export { type CompiledQuery, compileAstToSql } from "./ast/compiler.js";
export {
  type DateWindow,
  DateWindowSchema,
  type FilterField,
  FilterFieldSchema,
  type FilterPredicate,
  FilterPredicateSchema,
  type GroupByDimension,
  GroupByDimensionSchema,
  type MetricMethod,
  MetricMethodSchema,
  type MetricName,
  MetricNameSchema,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
  RATIO_METRICS,
  windowLengthDays,
  windowsOverlap,
} from "./ast/schema.js";
export { createPrng } from "./dataset/prng.js";
export {
  type CheckoutSessionRow,
  DATASET_WINDOWS,
  DEVICES,
  type DeviceType,
  MARKETS,
  type MarketCode,
  PRODUCT_LINES,
  type ProductLine,
} from "./dataset/schema.js";
export {
  DEFAULT_SOCARRAT_SEED,
  type GenerateDatasetOptions,
  generateSocarratDataset,
} from "./dataset/socarrat.js";
export {
  detectSimpsonParadox,
  lintAstMethodology,
  type SubgroupDelta,
} from "./verifier/lint.js";
export {
  type StructuredClaim,
  StructuredClaimSchema,
  type VerificationIssue,
  type ViolationCode,
  ViolationCodeSchema,
} from "./verifier/schema.js";
export {
  createDuckDbWorkerClient,
  type DuckDbWorkerClient,
} from "./worker/client.js";
export type {
  InitResponsePayload,
  QueryExecutionResult,
  SqlRow,
  WorkerRequest,
  WorkerResponse,
} from "./worker/protocol.js";
