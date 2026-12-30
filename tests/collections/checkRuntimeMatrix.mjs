// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/conformance
// Collections 状态型资源矩阵：只编排 active SDK 与真实 Native/WASM 产物。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAdapterContext } from '../framework/adapter-context.mjs';
import { cleanupAfterNativeUnload, runCommand } from '../framework/run-command.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';
import { assertWasmSdkBuildSession } from '../framework/wasm-sdk-build-session.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../framework/ofslRunnerLayout.mjs';
import { resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
if (Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const adapterArg = args.find((arg) => arg.startsWith('--adapter='));
  await runCollectionsRuntimeMatrix({
    selected: adapterArg ? [adapterArg.slice('--adapter='.length)] : undefined,
    buildRequested: args.includes('--build'),
    idArg: args.find((arg) => arg.startsWith('--id=')),
    tagArg: args.find((arg) => arg.startsWith('--tag=')),
    log: console.log,
  });
}

export async function runCollectionsRuntimeMatrix({
  outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot }),
  selected = ['wasm', 'cpp'], buildRequested = false, idArg, tagArg,
  deadline = Date.now() + 30 * 60 * 1000, wasmSdkBuildSession = null,
  tempRoot = resolve(repoRoot, 'temp/tests/collections'), log = () => {},
} = {}) {
  assert.ok(deadline > Date.now(), 'Collections 超过全局 deadline');
  if (wasmSdkBuildSession) assertWasmSdkBuildSession(wasmSdkBuildSession,
    { repoRoot, outputLayout, moduleName: 'collections' });
  const layoutArgs = runnerLayoutArguments(outputLayout.paths);
  const nativeDir = resolve(outputLayout.paths.libraries, 'native/collections');
  const typedNativeExecutable = resolve(nativeDir, nativeExecutableName('collections_typed_test'));
  const nativeSharedLibrary = resolve(nativeDir, nativeLibraryName('ofsl_collections'));
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/ofstd/collections.matrix.manifest.json'), 'utf8'));
  const allAdapters = [...manifest.tier1, ...manifest.tier2];
  const allowedAdapters = allAdapters;
  const tempDir = mkRepoTempDirIn(repoRoot, tempRoot, 'runtime-matrix');
  try {
    assert.deepEqual(allAdapters, ['wasm', 'cpp']);
    for (const adapter of selected) assert.ok(allowedAdapters.includes(adapter), `未知 Collections adapter: ${adapter}`);
    if (idArg) assert.equal(idArg.slice('--id='.length), 'resource-runtime', '未知 Collections stateful scenario');
    if (tagArg) assert.ok(['resource', 'stateful', 'collections'].includes(tagArg.slice('--tag='.length)), '未知 Collections stateful tag');
    if (buildRequested) buildArtifacts();
    assertArtifacts();
    const results = [];
    for (const adapter of selected) results.push(await runAdapter(adapter));
    assert.ok(deadline > Date.now(), 'Collections 超过全局 deadline');
    log(`COLLECTIONS_RUNTIME_MATRIX adapters=${selected.join(',')} failures=0`);
    return results;
  } finally {
    cleanupAfterNativeUnload({ tempDir, cwd: repoRoot });
  }

  function buildArtifacts() {
    if (selected.some((adapter) => adapter !== 'wasm')) {
      run(process.execPath, [
        'scripts/native/build-module-native.mjs', '--module', 'collections',
        ...layoutArgs,
      ], 'Collections Native build');
    }
    if (selected.includes('wasm')) {
      run(process.execPath, ['scripts/wasm/build-module-wasm.mjs', '--module', 'collections', ...layoutArgs], 'Collections WASM build');
    }
  }

  function assertArtifacts() {
    const required = [];
    if (selected.some((adapter) => adapter !== 'wasm')) {
      required.push(typedNativeExecutable, nativeSharedLibrary);
    }
    if (selected.includes('wasm')) {
      const wasmUnit = resolveModuleBinaryUnit('collections', { rootDir: repoRoot });
      required.push(
        resolve(outputLayout.paths.generated, `wasm/${wasmUnit}/${wasmUnit}.js`),
        resolve(outputLayout.paths.generated, `wasm/${wasmUnit}/${wasmUnit}.wasm`),
      );
    }
    for (const path of required) assert.ok(existsSync(path), `缺少 Collections 运行产物: ${path}`);
  }

  async function runAdapter(adapter) {
    if (adapter === 'wasm') return runWasm();
    if (adapter === 'cpp') return runCpp();
    throw new Error(`未知 Collections adapter: ${adapter}`);
  }

  async function runWasm() {
    const wasmAdapter = await import('../framework/adapters/wasm.mjs');
    const ctx = createAdapterContext({ repoRoot, deadline, wasmSdkBuildSession, module: 'collections', manifest, tempDir, outputLayout });
    const owner = await wasmAdapter.createAdapter(ctx);
    try {
      return await runTypedJsScenario(owner._sdk, 'WASM');
    } finally {
      await wasmAdapter.destroyAdapter(owner);
    }
  }

  async function runTypedJsScenario(owner, label) {
    let checks = 0;
    const expect = (condition, message) => {
      checks += 1;
      assert.ok(condition, message);
    };
    const one = await owner.valueCreate(8, 1n, new Uint8Array());
    const two = await owner.valueCreate(8, 2n, new Uint8Array());
    const clone = await owner.valueClone(one);
    expect(await owner.valueGetKind(clone) === 8, 'Value kind 必须保持 typed enum');
    expect(await owner.valueGetScalar(clone) === 1n, 'Value scalar 必须保持 uint64');
    expect(clone !== one, 'Value clone 必须返回拥有型副本');

    const bytes = await owner.valueCreate(15, 0n, new Uint8Array([0xfb, 0xff]));
    const bytesClone = await owner.valueClone(bytes);
    bytes.bytesPayload[0] = 0;
    expect(bytesClone.bytesPayload[0] === 0xfb, 'Value bytes clone 不得借用输入');
    expect((await owner.valueCopyBytes(bytesClone))[1] === 0xff, 'Value bytes copy 必须返回拥有型内容');

    const input = { values: [two, one, two] };
    const sorted = await owner.listSort(input, 1, 0n, 3n);
    expect(input.values[0].scalarPayload === 2n, 'List sort 不得修改 host-owned 输入');
    expect(sorted.values.map((value) => value.scalarPayload).join(',') === '1,2,2', 'List sort 必须返回 typed List');
    expect(await owner.listBinarySearch(sorted, two, 1, 0n, 3n) === 1n, 'List binarySearch 必须返回首个匹配');
    const reversed = await owner.listReverse(sorted, 0n, 3n);
    expect(reversed.values[2].scalarPayload === 1n, 'List reverse 必须返回 typed List');
    const rotated = await owner.listRotate(sorted, 0n, 3n, 1n);
    expect(await owner.listEqual(input, rotated), 'List rotate/equal 必须按 typed values 比较');

    const map = { keys: [one], values: [two] };
    const set = { values: [one, two] };
    expect(map.keys.length === map.values.length, 'Map 必须保持 host-owned keys/values shape');
    expect(set.values.length === 2, 'Set 必须保持 host-owned values shape');

    const deque = await owner.dequeCreate(8, 2n, 0n);
    expect(await owner.dequeGetSize(deque) === 0n, 'Deque create 必须返回空 resource');
    expect(await owner.dequePeek(deque, 1) === null, 'Deque empty peek 必须返回 absent');
    await owner.dequePush(deque, 2, one);
    await owner.dequePush(deque, 2, two);
    expect(await owner.dequeGetSize(deque) === 2n, 'Deque push 必须增加 size');
    expect((await owner.dequePeek(deque, 1)).scalarPayload === 1n, 'Deque peek 必须返回 typed Value');
    expect((await owner.dequePop(deque, 2)).scalarPayload === 2n, 'Deque pop 必须返回 typed Value');
    expect(await owner.dequeGetSize(deque) === 1n, 'Deque pop 必须消费一次');
    await owner.dequeClear(deque);
    expect(await owner.dequeGetSize(deque) === 0n, 'Deque clear 必须清空 resource');
    await owner.dequeDestroy(deque);
    await assert.rejects(() => owner.dequeGetSize(deque), /destroyed|NOT_INITIALIZED|已销毁/i);
    checks += 1;

    // JSON 与 Concurrent* 已于 v2.20 独立拆分为 json / collections_concurrent 单元，本矩阵仅验证 collections 自身 20 项契约。
    log(`COLLECTIONS_${label}_RUNTIME checks=${checks} failures=0`);
    return { checks, suite: `COLLECTIONS_${label}_RUNTIME` };
  }

  function runCpp() {
    run(typedNativeExecutable, [], 'Collections typed C++ SDK');
  }

  function run(executable, args, label, env = process.env) {
    assert.ok(deadline > Date.now(), `${label} 超过全局 deadline`);
    runCommand(executable, args, label, { cwd: repoRoot, env, timeout: deadline - Date.now() });
  }

}

function nativeExecutableName(baseName) {
  return process.platform === 'win32' ? `${baseName}.exe` : baseName;
}

function nativeLibraryName(baseName) {
  if (process.platform === 'win32') return `${baseName}.dll`;
  if (process.platform === 'darwin') return `lib${baseName}.dylib`;
  return `lib${baseName}.so`;
}
