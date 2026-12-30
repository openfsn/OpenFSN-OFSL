import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';

const root = new URL('../../temp/p48-assets-20261021/runtime/', import.meta.url);
await mkdir(root, { recursive: true });
await writeFile(new URL('README.md', root), '本目录由 Plan0048 Runtime owner 创建，保存本轮合成 glue/WASM 夹具；不包含正式制品。\n');
async function glue(name) {
  const url = new URL(`${name}.mjs`, root);
  await writeFile(url, `export default (options) => ({ HEAPU8: new Uint8Array(64), marker: ${JSON.stringify(name)}, located: options.locateFile("unit.wasm") });\n`);
  return url;
}

test('defaultModuleUrl 支持包内默认地址，显式 URL 与 map 保留覆盖优先级', async () => {
  const defaultUrl = await glue('default');
  const explicitUrl = await glue('explicit');
  const mapUrl = await glue('map');
  const first = await loadOfslWasm('default_only', { defaultModuleUrl: defaultUrl });
  assert.equal(first.instance.located, new URL('unit.wasm', defaultUrl).href);
  assert.equal(first.instance.marker, 'default');
  configureOfslRuntime({ moduleUrls: { default_map: mapUrl } });
  const mapped = await loadOfslWasm('default_map', { defaultModuleUrl: defaultUrl });
  assert.equal(mapped.instance.located, new URL('unit.wasm', mapUrl).href);
  assert.equal(mapped.instance.marker, 'map');
  const explicit = await loadOfslWasm('default_map', { moduleUrl: explicitUrl, defaultModuleUrl: defaultUrl });
  assert.equal(explicit.instance.located, new URL('unit.wasm', explicitUrl).href);
  assert.equal(explicit.instance.marker, 'explicit');
  await assert.rejects(loadOfslWasm('default_empty_fallback', { moduleUrl: '', defaultModuleUrl: '' }),
    (error) => error.url.endsWith('/dist/wasm/default_empty_fallback/default_empty_fallback.js'));
});

test('URL lane 仅调用一次有状态 resolver，缓存、import 和 locateFile 共用快照', async () => {
  const firstUrl = await glue('snapshot-first');
  const secondUrl = await glue('snapshot-second');
  let calls = 0;
  configureOfslRuntime({ resolveModuleUrl: () => (++calls === 1 ? firstUrl : secondUrl) });
  const first = await loadOfslWasm('default_snapshot', { defaultModuleUrl: 'file:///unused.mjs' });
  assert.equal(calls, 1);
  assert.equal(first.instance.marker, 'snapshot-first');
  assert.equal(first.instance.located, new URL('unit.wasm', firstUrl).href);
  configureOfslRuntime({ resolveModuleUrl: () => firstUrl });
  assert.equal(await loadOfslWasm('default_snapshot'), first);
});

test('map.has 与 resolver 存在判定保留空值解析，不下降到默认地址', async () => {
  const defaultUrl = await glue('should-not-load');
  configureOfslRuntime({ moduleUrls: { default_invalid: 'http://[' } });
  await assert.rejects(loadOfslWasm('default_invalid', { defaultModuleUrl: defaultUrl }), TypeError);
  for (const value of ['', null, undefined]) {
    configureOfslRuntime({ resolveModuleUrl: () => value });
    await assert.rejects(loadOfslWasm('default_empty', { defaultModuleUrl: defaultUrl }));
  }
});

test('普通 instance 不解析 URL，显式工厂绕共享缓存，configuredFactory 按身份缓存', async () => {
  configureOfslRuntime({ resolveModuleUrl: () => { throw new Error('不应解析 instance'); } });
  const instance = { HEAPU8: new Uint8Array(64) };
  assert.equal((await loadOfslWasm('default_instance', { instance })).instance, instance);
  const url = await glue('factory');
  configureOfslRuntime({ resolveModuleUrl: () => url });
  let calls = 0;
  const factory = (options) => ({ HEAPU8: new Uint8Array(64), located: options.locateFile('unit.wasm'), serial: ++calls });
  const first = await loadOfslWasm('default_factory', { moduleFactory: factory });
  assert.notEqual(await loadOfslWasm('default_factory', { moduleFactory: factory }), first);
  configureOfslRuntime({ moduleFactories: { default_configured: factory } });
  const shared = await loadOfslWasm('default_configured');
  configureOfslRuntime({ resolveModuleUrl: () => { throw new Error('配置工厂缓存命中不应解析 URL'); } });
  assert.equal(await loadOfslWasm('default_configured'), shared);
  configureOfslRuntime({ resolveModuleUrl: () => url });
  assert.notEqual(await loadOfslWasm('default_configured', { noCache: true }), shared);
  configureOfslRuntime({ moduleFactories: { default_configured: () => ({ HEAPU8: new Uint8Array(64) }) } });
  assert.notEqual(await loadOfslWasm('default_configured'), shared);
});
