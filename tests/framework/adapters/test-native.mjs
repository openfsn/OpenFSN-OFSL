import { createCompositeHarnessAdapter, destroyCompositeHarnessAdapter } from './test-composite-harness.mjs';

// test-only Native lane：复用 composite harness 模拟 C ABI 字节边界，不含产品算法。
/**
 * @param {import('../adapter-context.mjs').AdapterContext} ctx
 */
export async function createAdapter(ctx) {
  return createCompositeHarnessAdapter('test-native', ctx);
}

export async function destroyAdapter(handle) {
  await destroyCompositeHarnessAdapter(handle);
}
