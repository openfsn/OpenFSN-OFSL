// O2 dispose 分派辅助：按资源伴生清理与 destroy/dispose 返回类型分派 async / sync / null。
import type { V2DisposeInput, V2DisposeKind } from './types.js';

/**
 * 依据 RFC-0042 / RFC-0046 O2 决策分派 TS SDK dispose 协议：
 * - 异步 WASM 资源或异步 destroy/dispose 返回 `'async'`（生成 `async [Symbol.asyncDispose]()`）；
 * - 显式纯同步 void 返回 `'sync'`（生成 `[Symbol.dispose]()`）；
 * - 无资源清理语义返回 `null`。
 */
export function resolveTsSdkDisposeKind({ resourceCompanion = null, functions = [] }: V2DisposeInput = {}): V2DisposeKind {
  if (resourceCompanion !== null && resourceCompanion !== undefined) return 'async';
  const destroyFunction = functions.find((fn) => fn.sdkSignatureModel?.isDestroy);
  if (destroyFunction) {
    return destroyFunction.sdkSignatureModel?.disposeKind === 'sync' ? 'sync' : 'async';
  }
  const disposeFunction = functions.find((fn) => (
    fn.method === 'dispose'
    && fn.sdkSignatureModel?.isStatic !== true
    && fn.sdkSignatureModel?.tsParamList === ''
    && fn.sdkSignatureModel?.tsReturnType === 'void'
  ));
  if (!disposeFunction) return null;
  return disposeFunction.sdkSignatureModel?.disposeKind === 'sync' ? 'sync' : 'async';
}
