// @openfsn/ofsl-matrix-kit 公共入口：导出目标矩阵、向量编解码、断言及 log-kit 摘要接口。
export { assertExpect } from './assertions.js';
export { formatMatrixSummaryForLogKit } from './logSummary.js';
export type { FormatMatrixSummaryOptions } from './logSummary.js';
export {
  assertRequiredEvidenceRows,
  executionTargetForPlatform,
  normalizeExecutionTarget,
  vectorMatchesExecutionTarget,
} from './targetMatrix.js';
export {
  TYPED_ARGS_KIND,
  bytesToHex,
  decodeConcat,
  decodeInput,
  decodeSegment,
  decodeTypedValue,
  encodeTypedValue,
  hexToBytes,
  isTypedArgsInput,
} from './vectorCodec.js';
export type {
  EvidenceRow,
  EvidenceStatus,
  ExecutionBrowser,
  ExecutionHost,
  ExecutionTarget,
  LogKitDiagnosticSummary,
  MatrixAssertContext,
  MatrixCaseResult,
  MatrixExpectBytes,
  MatrixExpectError,
  MatrixExpectSpec,
  MatrixManifest,
  MatrixMethodInfo,
  MatrixStep,
  MatrixVector,
  TargetMatrixSpec,
  TypedArgsInput,
} from './types.js';
