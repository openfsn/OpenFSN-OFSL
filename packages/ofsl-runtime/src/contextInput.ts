// Runtime 内部已校验 context 输入标记，防止跨 WASM 实例传递。

const validatedContextInputBrand = Symbol('ofsl.runtime.validated-context-input');

export interface ValidatedContextInput {
  readonly [validatedContextInputBrand]: true;
  readonly wasm: { readonly moduleName: string };
  readonly handle: number | bigint;
}

export function createValidatedContextInput(
  wasm: { readonly moduleName: string },
  handle: number | bigint,
): ValidatedContextInput {
  return Object.freeze({
    [validatedContextInputBrand]: true as const,
    wasm,
    handle,
  });
}

export function isValidatedContextInput(value: unknown): value is ValidatedContextInput {
  return value !== null && typeof value === 'object'
    && (value as Record<symbol, unknown>)[validatedContextInputBrand] === true;
}

export function getValidatedContextInputHandle(
  value: unknown,
  expectedWasm: unknown = undefined,
): number | bigint {
  if (!isValidatedContextInput(value)) {
    throw new TypeError('受保护调用需要经 Runtime 校验的 context 输入');
  }
  if (expectedWasm !== undefined && value.wasm !== expectedWasm) {
    throw new Error(`OFSL context for ${value.wasm.moduleName} cannot cross WASM instances`);
  }
  return value.handle;
}
