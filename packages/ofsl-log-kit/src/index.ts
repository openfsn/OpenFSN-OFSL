// @openfsn/ofsl-log-kit 公开入口：导出 DiagnosticBundle、摘要、查询、追踪、对比与 CLI 工具。

export {
  DIAGNOSTIC_BUNDLE_MAX_BYTES,
  DIAGNOSTIC_BUNDLE_SCHEMA_VERSION,
  DIAGNOSTIC_SUMMARY_MAX_BYTES,
  createDiagnosticBundle,
  loadDiagnosticBundle,
  parseDiagnosticInput,
  redactDiagnosticContext,
  validateDiagnosticBundle,
  type CreateDiagnosticBundleInput,
  type CreateDiagnosticBundleOptions,
  type DiagnosticBundle,
  type DiagnosticEvent,
  type DiagnosticFaultEntry,
  type DiagnosticInstanceInfo,
  type DiagnosticLevel,
  type DiagnosticSpan,
  type DiagnosticTarget,
  type ValidateDiagnosticBundleOptions,
  type ValidateDiagnosticBundleResult,
} from './bundle.js';
export {
  DIAGNOSTIC_SUMMARY_SCHEMA_VERSION,
  formatDiagnosticSummaryJson,
  summarizeDiagnostics,
  type DiagnosticSummary,
  type DiagnosticSummaryErrorItem,
  type DiagnosticSummarySpanItem,
  type SummarizeDiagnosticsOptions,
} from './summary.js';
export {
  queryDiagnostics,
  traceDiagnostics,
  type DiagnosticQueryFilter,
  type DiagnosticQueryResult,
  type TraceDiagnosticsOptions,
  type TraceTimeline,
} from './query.js';
export {
  diffDiagnostics,
  type DiagnosticDiffResult,
  type ErrorCodeDelta,
} from './diff.js';
export { runCli } from './cli.js';
