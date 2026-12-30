// WASM 加载诊断信息构造器：只记录可观测事实与脱敏后的 URL。

export type OfslWasmLoadStage = 'resolve' | 'import' | 'wasm-read' | 'integrity' | 'factory' | 'abi';

export type OfslWasmLoadCode =
  | 'OFSL_WASM_RESOLVE_FAILED'
  | 'OFSL_WASM_IMPORT_FAILED'
  | 'OFSL_WASM_READ_FAILED'
  | 'OFSL_WASM_INTEGRITY_FAILED'
  | 'OFSL_WASM_FACTORY_FAILED'
  | 'OFSL_WASM_ABI_FAILED';

export interface OfslWasmLoadError extends Error {
  readonly code: OfslWasmLoadCode;
  readonly moduleName: string;
  readonly stage: OfslWasmLoadStage;
  readonly url: string | null;
  readonly cause: unknown;
  readonly reason: string;
  readonly status?: number;
  readonly mime?: string | null;
}

const stages: Record<OfslWasmLoadStage, readonly [OfslWasmLoadCode, string]> = {
  resolve: ['OFSL_WASM_RESOLVE_FAILED', 'WASM 资产解析失败'],
  import: ['OFSL_WASM_IMPORT_FAILED', 'WASM glue 导入失败'],
  'wasm-read': ['OFSL_WASM_READ_FAILED', 'WASM 字节读取失败'],
  integrity: ['OFSL_WASM_INTEGRITY_FAILED', 'WASM 完整性校验失败'],
  factory: ['OFSL_WASM_FACTORY_FAILED', 'WASM 工厂创建失败'],
  abi: ['OFSL_WASM_ABI_FAILED', 'WASM ABI 校验失败'],
};

export function loadFailure(
  moduleName: string,
  stage: OfslWasmLoadStage,
  url: string | URL | null | undefined,
  cause: unknown,
  reason = 'unknown',
  response?: Response,
): OfslWasmLoadError {
  let displayedUrl: string | null = null;
  if (url) {
    try {
      const safe = new URL(url);
      safe.username = '';
      safe.password = '';
      safe.search = '';
      safe.hash = '';
      // 非层次 URL 的 pathname 可能直接包含凭据或整个脚本文本。
      displayedUrl = ['http:', 'https:', 'file:'].includes(safe.protocol) ? safe.href : `${safe.protocol}<资源>`;
    } catch { /* 无可解析地址时不展示原始输入。 */ }
  }
  const [code, message] = stages[stage];
  const ErrorType = cause instanceof TypeError ? TypeError : cause instanceof RangeError ? RangeError : Error;
  const error = new ErrorType(displayedUrl ? `${message}（${displayedUrl}）` : message, { cause });
  const extra: {
    code: OfslWasmLoadCode;
    moduleName: string;
    stage: OfslWasmLoadStage;
    url: string | null;
    reason: string;
    status?: number;
    mime?: string | null;
  } = { code, moduleName, stage, url: displayedUrl, reason };
  if (response) {
    extra.status = response.status;
    extra.mime = response.headers.get('content-type');
  }
  return Object.assign(error, extra) as OfslWasmLoadError;
}
