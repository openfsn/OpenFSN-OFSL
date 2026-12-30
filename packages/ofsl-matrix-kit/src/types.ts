// OFSL 矩阵测试契约核心类型定义：包含清单、用例结果、目标矩阵与 ofsl-log-kit 摘要接口。

export type ExecutionHost = 'windows' | 'linux' | 'macos' | 'android' | 'ios' | 'web';
export type ExecutionBrowser = 'chromium' | 'firefox' | 'webkit';
export type EvidenceStatus = 'pass' | 'blocked' | 'fail';

export interface ExecutionTarget {
  readonly host: ExecutionHost;
  readonly browser?: ExecutionBrowser;
}

export interface TargetMatrixSpec {
  hosts?: readonly ExecutionHost[] | string[];
  browsers?: readonly ExecutionBrowser[] | string[];
}

export interface EvidenceRow {
  id: string;
  adapter: string;
  host?: string;
  browser?: string;
  status: EvidenceStatus;
  receipt?: {
    path: string;
    sha256: string;
  };
}

export interface MatrixStep {
  id?: string;
  method: string;
  input?: Record<string, unknown>;
  expect?: MatrixExpectSpec;
  requires?: string[];
  [key: string]: unknown;
}

export interface MatrixVector {
  id: string;
  method?: string;
  input?: Record<string, unknown>;
  expect?: MatrixExpectSpec;
  steps?: MatrixStep[];
  hosts?: string[];
  browsers?: string[];
  requires?: string[];
  adapters?: string[];
  tier?: number;
  [key: string]: unknown;
}

export interface MatrixManifest {
  module: string;
  execution?: string;
  tier1?: string[];
  tier2?: string[];
  vectors?: string[];
  idl?: string;
  inputMaterializer?: string;
  build?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface MatrixCaseResult {
  vectorId: string;
  adapter: string;
  method?: string;
  status: 'pass' | 'fail' | 'blocked' | 'skipped';
  durationMs: number;
  errorCode?: number;
  errorName?: string;
  errorMessage?: string;
}

export interface MatrixMethodInfo {
  params?: string[];
  paramTypes?: unknown[];
  namedTypes?: Record<string, unknown>;
}

export interface TypedArgsInput {
  kind: 'ofsl.matrix.typedArgs.v1';
  names: string[];
  values: unknown[];
  descriptors: unknown[];
  namedTypes: Record<string, unknown>;
  named: Record<string, unknown>;
}

export interface MatrixExpectError {
  code: number;
  name: string;
}

export interface MatrixExpectBytes {
  hex?: string;
  $ofslBytesHex?: string;
  utf8?: string;
  length?: number;
  prefix?: string;
}

export interface MatrixExpectSpec {
  error?: MatrixExpectError;
  bytes?: MatrixExpectBytes;
  json?: unknown;
  jsonOptions?: { unknownFields?: 'reject' | 'allow' };
  value?: unknown;
  null?: boolean;
}

export interface MatrixAssertContext {
  vectorId: string;
  adapter: string;
  method: string;
}

/**
 * 与 RFC-0046 `@openfsn/ofsl-log-kit` `diagnostic-summary.json`（<= 8 KB）对齐的摘要输出接口。
 */
export interface LogKitDiagnosticSummary {
  schemaVersion: 'ofsl-diagnostic-summary@1';
  source: 'ofsl-matrix-kit';
  module: string;
  generatedAt: string;
  status: 'pass' | 'fail' | 'blocked';
  counts: {
    total: number;
    passed: number;
    failed: number;
    blocked: number;
    skipped: number;
  };
  failures: Array<{
    vectorId: string;
    adapter: string;
    method?: string;
    errorCode?: number;
    errorName?: string;
    message: string;
  }>;
  truncated: boolean;
  byteLength: number;
}
