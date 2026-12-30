import { createCompositeHarnessAdapter, destroyCompositeHarnessAdapter } from './test-composite-harness.mjs';

// test-only WASM lane：复用 composite harness 验证生成 TS SDK 的 typed args 编码。
/**
 * @param {import('../adapter-context.mjs').AdapterContext} ctx
 */
export async function createAdapter(ctx) {
  return createCompositeHarnessAdapter('test-wasm', ctx);
}

export async function destroyAdapter(handle) {
  await destroyCompositeHarnessAdapter(handle);
}
