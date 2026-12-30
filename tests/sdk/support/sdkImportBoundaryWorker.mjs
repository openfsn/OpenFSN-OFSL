import assert from 'node:assert/strict';
import { createRequire, register } from 'node:module';

const allowedEntries = new Map([
  ['build-sdk.mjs', new URL('../../../scripts/sdk/build-sdk.mjs', import.meta.url)],
  ['sdk-packages.mjs', new URL('../../../scripts/sdk/sdk-packages.mjs', import.meta.url)],
]);
const args = process.argv.slice(2);
assert.equal(args.length, 1, 'SDK 导入边界 worker 仅接受一个固定入口名');
const entryUrl = allowedEntries.get(args[0]);
assert.ok(entryUrl, 'SDK 导入边界 worker 不接受未登记入口');

const importHook = `
export async function resolve(specifier, context, nextResolve) {
  const result = await nextResolve(specifier, context);
  if (/\\/scripts\\/compiler\\/compile-dsl\\.mjs$|\\/restricted-ts\\/|\\/node_modules\\/typescript\\//u.test(result.url)) {
    throw new Error('SDK 元数据导入不应加载 Compiler、RestrictedTS 或 TypeScript：' + result.url);
  }
  return result;
}
`;
register(`data:text/javascript,${encodeURIComponent(importHook)}`);
await import(entryUrl.href);
const require = createRequire(import.meta.url);
const loadedTypeScript = Object.keys(require.cache).filter((path) => /[\\/]node_modules[\\/]typescript[\\/]/u.test(path));
assert.deepEqual(loadedTypeScript, [], '仅导入 SDK 元数据入口不应加载 TypeScript');
