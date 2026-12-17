export {
  type CompiledQuery,
  compileAstToSql,
  compileSourceRowsSql,
  type F1TableRef,
} from "./ast/compiler.js";
export {
  DEFAULT_F1_WINDOWS,
  type F1Window,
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
  type OrderBy,
  OrderBySchema,
  PACE_METRICS,
  type QueryAST,
  type QueryASTInput,
  QueryASTSchema,
  type RoundsWindow,
  roundsWindowLength,
  type StintWindow,
  TIMING_METRICS,
  windowsOverlap,
} from "./ast/schema.js";
export {
  deserializeQueryStateFromParams,
  type SerializedQueryState,
  serializeQueryStateToParams,
  type UrlSurfaceMode,
} from "./ast/url.js";
export {
  F1_CIRCUITS,
  F1_COMPOUNDS,
  F1_DRIVER_CODES,
  F1_DRIVER_NAMES,
  F1_DRIVERS,
  F1_RACES,
  F1_ROUNDS_BY_SEASON,
  F1_SEASONS,
  F1_SESSION_NAMES,
  F1_SNAPSHOT_STATS,
  F1_TEAMS,
  F1_WEATHER_CONDITIONS,
  type F1Compound,
  type F1DriverMeta,
  type F1RaceMeta,
  type F1Season,
  type F1SessionName,
  type F1Team,
  type F1WeatherCondition,
  findF1Race,
} from "./dataset/f1.js";
export {
  type AuditVerdictChoice,
  buildDailyChallenge,
  classifyVerificationResult,
  type DailyChallengeRound,
  type DailyChallengeSet,
  evaluateAuditGuess,
  formatDailyShareSummary,
  type RoundEvaluation,
} from "./game/daily.js";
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
export { buildClaimFromResult, unitForScalar } from "./verifier/claim-builder.js";
export {
  detectSimpsonParadox,
  lintAstMethodology,
  lintStintSampleDisparity,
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
  buildCreateF1TableSql,
  F1_TABLE_NAMES,
  F1_TABLE_SCHEMAS,
  type F1TableName,
  isGzipBytes,
  normalizeCellValue,
  registeredFileName,
} from "./worker/shared.js";
