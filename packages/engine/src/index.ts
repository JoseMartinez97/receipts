export { type CompiledQuery, compileAstToSql, compileSourceRowsSql } from "./ast/compiler.js";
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
export {
  deserializeQueryStateFromParams,
  type SerializedQueryState,
  serializeQueryStateToParams,
  type UrlSurfaceMode,
} from "./ast/url.js";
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
  buildLiarTraps,
  type LiarTrapFixture,
  type LiarTrapId,
} from "./liar/traps.js";
export {
  DEFAULT_DEMO_QUESTION,
  type NLParseResult,
  parseNaturalLanguageToAst,
} from "./nl/parser.js";
export { buildClaimFromResult } from "./verifier/claim-builder.js";
export {
  detectSimpsonParadox,
  lintAstMethodology,
  type SubgroupDelta,
} from "./verifier/lint.js";
export {
  type ClaimUnit,
  ClaimUnitSchema,
  type StructuredClaim,
  type StructuredClaimInput,
  StructuredClaimSchema,
  type VerificationIssue,
  type VerificationResult,
  type ViolationCode,
  ViolationCodeSchema,
} from "./verifier/schema.js";
export {
  type AstExecutor,
  findSimpsonParadoxes,
  type SimpsonFinding,
  verifyClaim,
} from "./verifier/verify.js";
export {
  type BrowserDuckDbOptions,
  type BrowserDuckDbSession,
  createBrowserDuckDbSession,
} from "./worker/browser-executor.js";
export type {
  InitResponsePayload,
  QueryExecutionResult,
  SqlRow,
} from "./worker/protocol.js";
export {
  CHECKOUT_SESSIONS_SCHEMA,
  CREATE_CHECKOUT_SESSIONS_SQL,
  formatSocarratCsv,
  normalizeCellValue,
} from "./worker/shared.js";
