import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSdkTargetsRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { createAdapterContext } from '../../framework/adapter-context.mjs';
import { assertExpect, normalizeError } from '../../framework/assert-expect.mjs';
import { decodeInput } from '../../framework/decode-input.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { buildAdapterLoaders } from '../../framework/adapters/registry.mjs';
import { loadModuleIdl, loadModuleIdlFromManifest, loadErrorRegistry, assertMethodExists, validateExpectError } from '../../framework/load-idl.mjs';
import { createDeadline, runChecked } from '../core/native-conformance-runner.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const layoutEnvironment = createOfslOutputLayoutEnvironment(outputLayout);
const corpusPath = resolve(repoRoot, 'tests/fixtures/ofstd-conformance/negative.json');
const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
const deadline = createDeadline(30 * 60 * 1000);
const node = process.execPath;
const requestedAdapter = process.argv.find((arg) => arg.startsWith('--adapter='))?.slice('--adapter='.length);
const requestedCase = process.argv.find((arg) => arg.startsWith('--case='))?.slice('--case='.length);
const activeAdapters = activeMatrixAdapters();
const frozenAdapters = frozenMatrixAdapters();
const selectedAdapters = requestedAdapter ? [requestedAdapter] : [...activeAdapters];
const receipts = new Set();
const startedAdapters = new Set();
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'ofstd', 'negative'], 'capability');
const adapterLoaders = buildAdapterLoaders();
const adapterEntries = new Map();
const moduleContexts = new Map();

try {
  if (requestedAdapter) assert.ok(activeAdapters.includes(requestedAdapter), `只允许 active adapter: ${requestedAdapter}`);
  validateCorpus();
  const cases = corpus.cases.filter((item) => !requestedCase || item.id === requestedCase);
  assert.ok(cases.length > 0, `没有匹配的负例 case: ${requestedCase ?? '<all>'}`);
  if (requestedCase) {
    for (const item of cases) {
      assert.ok(selectedFor(item).length > 0, `${item.id} 未声明 requested adapter=${requestedAdapter}`);
    }
  }

  for (const item of cases) {
    checkDeadline(`case ${item.id}`);
    if (item.kind === 'permission-contract') {
      runPermissionContract(item);
      continue;
    }
    if (item.kind === 'foundation-runtime') {
      await runFoundationRuntime(item);
      continue;
    }
    if (item.kind === 'memory-resource') {
      await runMemoryResource(item);
      continue;
    }
    if (item.kind === 'collections-resource') {
      await runCollectionsResource(item);
      continue;
    }
    await runVectorCase(item);
  }

  assert.deepEqual(
    [...receipts].sort(),
    [...expectedReceiptIds(cases)].sort(),
    '负例 receipt 必须精确覆盖每个选中 case/adapter lane',
  );
  const unexpectedStarts = [...startedAdapters].filter((adapter) => !selectedAdapters.includes(adapter));
  assert.deepEqual(unexpectedStarts, [], '负例不得启动未选中的 adapter');
  const frozenStarted = [...startedAdapters].filter((adapter) => frozenAdapters.includes(adapter));
  assert.deepEqual(frozenStarted, [], '负例默认执行不得启动 frozen adapter');

  for (const gap of corpus.coverageGaps) {
    console.log(`OFSTD_NEGATIVE_GAP id=${gap.id} category=${gap.category} status=not-covered reason=${gap.reason}`);
  }
  console.log(`OFSTD_NEGATIVE_CAPABILITY cases=${cases.length} lanes=${receipts.size} failures=0 cleanup=deferred deadline=verified started=${[...startedAdapters].sort().join(',') || 'none'} frozenStarted=${frozenStarted.length === 0 ? 'none' : frozenStarted.join(',')} gaps=${corpus.coverageGaps.length}`);
} finally {
  for (const entry of adapterEntries.values()) {
    await entry.mod.destroyAdapter(entry.handle);
  }
  cleanupRepoTempDir(repoRoot, tempDir);
  assert.equal(existsSync(tempDir), false, '负例临时目录未清理');
  console.log(`OFSTD_NEGATIVE_CAPABILITY_CLEANUP cleanup=verified receipts=${receipts.size}`);
}

function activeMatrixAdapters() {
  const registry = loadSdkTargetsRegistry();
  const adapters = registry.targets
    .filter((target) => target.supportStatus === 'active' && target.matrixAdapter)
    .map((target) => target.matrixAdapter);
  return [...new Set(adapters)].filter((adapter) => ['wasm', 'cpp'].includes(adapter));
}

function frozenMatrixAdapters() {
  return [...new Set(loadSdkTargetsRegistry().targets
    .filter((target) => target.supportStatus === 'frozen' && target.matrixAdapter)
    .map((target) => target.matrixAdapter))];
}

function validateCorpus() {
  assert.equal(corpus.schemaVersion, 1, '负例 corpus schemaVersion 必须为 1');
  assert.deepEqual([...corpus.activeAdapters].sort(), [...activeAdapters].sort(), 'corpus activeAdapters 必须来自 active registry');
  assert.ok(Array.isArray(corpus.cases) && corpus.cases.length > 0, '负例 corpus 不能为空');
  const ids = new Set();
  const covered = new Set();
  const errors = loadErrorRegistry(repoRoot);

  for (const item of corpus.cases) {
    assert.ok(typeof item.id === 'string' && item.id.length > 0, '负例 case 必须有 id');
    assert.equal(ids.has(item.id), false, `负例 case id 重复: ${item.id}`);
    ids.add(item.id);
    assert.ok(Array.isArray(item.categories) && item.categories.length > 0, `${item.id} 缺少 categories`);
    for (const category of item.categories) covered.add(category);
    assert.ok(Array.isArray(item.adapters) && item.adapters.length > 0, `${item.id} 必须显式声明 adapters`);
    for (const adapter of item.adapters) {
      assert.ok(activeAdapters.includes(adapter), `${item.id} 使用了非 active adapter: ${adapter}`);
    }

    if (item.kind === 'vector') {
      const vector = item.source
        ? resolveVector(item)
        : { method: item.method, expect: item.expect, adapters: item.adapters };
      assert.equal(vector.adapters?.some((adapter) => item.adapters.includes(adapter)) ?? true, true, `${item.id} 与源向量 adapters 无交集`);
      validateModuleVector(item, vector, errors);
    } else if (item.kind === 'foundation-runtime') {
      const vector = resolveFoundationVector(item);
      assert.equal(vector.expect?.status, -2, `${item.id} 必须是明确的 invalid capability status`);
    } else if (item.kind === 'memory-resource' || item.kind === 'collections-resource' || item.kind === 'permission-contract') {
      continue;
    } else {
      throw new Error(`${item.id} 使用了不支持的 kind: ${item.kind}`);
    }
  }

  for (const category of corpus.requiredCategories) {
    assert.ok(covered.has(category) || corpus.coverageGaps.some((gap) => gap.category === category), `负例 corpus 未声明 category: ${category}`);
  }
}

function resolveVector(item) {
  assert.ok(typeof item.source === 'string', `${item.id} 缺少 source`);
  const sourcePath = resolve(repoRoot, item.source);
  assert.ok(sourcePath.startsWith(resolve(repoRoot, 'tests/modules/ofstd/vectors')), `${item.id} source 越出允许向量目录`);
  const vectors = JSON.parse(readFileSync(sourcePath, 'utf8'));
  const vector = vectors.find((entry) => entry.id === item.vectorId);
  assert.ok(vector, `${item.id} 找不到源向量 ${item.vectorId}`);
  return vector;
}

function resolveFoundationVector(item) {
  const vector = resolveVector(item);
  assert.equal(vector.operation, 'capabilityVersion', `${item.id} 必须验证 capabilityVersion`);
  return vector;
}

function validateModuleVector(item, vector, errors) {
  const manifest = loadManifest(item.module);
  const idlInfo = loadModuleIdlFromManifest(repoRoot, manifest);
  const sourceVector = item.source ? vector : null;
  const method = item.method ?? sourceVector?.method;
  assertMethodExists(idlInfo, method);
  const expected = item.expect ?? sourceVector?.expect;
  if (expected.error) {
    validateExpectError(item.module, expected.error, idlInfo, errors);
    assert.equal(expected.error.module, item.module, `${item.id} error.module 必须与 module 一致`);
  }
}

function loadManifest(moduleName) {
  const manifestPath = resolve(repoRoot, `tests/modules/ofstd/${moduleName}.matrix.manifest.json`);
  assert.ok(existsSync(manifestPath), `缺少 ${moduleName} matrix manifest`);
  return JSON.parse(readFileSync(manifestPath, 'utf8'));
}

async function runFoundationRuntime(item) {
  for (const adapter of selectedFor(item)) {
    checkDeadline(`${item.id}/${adapter}`);
    startedAdapters.add(adapter);
    const result = runOfslChecked({
      executable: node,
      args: ['tests/ofstd/check-foundation-runtime.mjs', `--adapter=${adapter}`, `--id=${item.vectorId}`],
      cwd: repoRoot,
      deadline,
      label: `Foundation negative ${item.id}/${adapter}`,
    });
    assert.equal(result.status, 0);
    addReceipt(item.id, adapter, -2);
  }
}

async function runVectorCase(item) {
  const manifest = loadManifest(item.module);
  const idlInfo = loadModuleIdlFromManifest(repoRoot, manifest);
  const sourceVector = item.source ? resolveVector(item) : null;
  const method = item.method ?? sourceVector.method;
  const input = item.input ?? sourceVector.input;
  const expected = item.expect ?? sourceVector.expect;
  for (const adapter of selectedFor(item)) {
    checkDeadline(`${item.id}/${adapter}`);
    const entry = await getAdapter(item.module, adapter, manifest);
    const decodedInput = decodeInput(input, idlInfo.methods.get(method));
    let actual;
    try {
      actual = await awaitDeadline(entry.handle.invoke(method, decodedInput, sourceVector ?? item), `${item.id}/${adapter}`);
    } catch (error) {
      actual = normalizeThrownError(error, item.module);
    }
    assertExpect(actual, expected, { vectorId: item.id, adapter, method });
    assertExpectedModule(actual, expected, item.module, item.id, adapter);
    addReceipt(item.id, adapter, expected.error?.code ?? 0);
  }
}

async function runMemoryResource(item) {
  for (const adapter of selectedFor(item)) {
    if (adapter === 'cpp') {
      startedAdapters.add(adapter);
      const executable = resolveOfslLayoutPath(outputLayout, `build/native/memory/${process.platform === 'win32' ? 'memory_resource_test.exe' : 'memory_resource_test'}`);
      assert.ok(existsSync(executable), `缺少 Memory resource executable: ${executable}`);
      const result = runOfslChecked({ executable, cwd: repoRoot, deadline, label: `${item.id}/cpp` });
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
      const match = output.match(/MEMORY_CPP_RESOURCE_SMOKE checks=(\d+) failures=0 errorTuples=verified module=memory/);
      assert.ok(match, 'Memory C++ resource smoke 必须输出完整 error tuple 证据');
      assert.ok(Number(match[1]) > 0, 'Memory C++ resource smoke 必须至少执行一个检查');
      addReceipt(item.id, adapter, 0);
      continue;
    }

    const manifest = loadManifest('memory');
    const mod = await loadAdapter('wasm');
    const ctx = adapterContext('memory', manifest);
    let owner;
    let peer;
    let buffer;
    let survivor;
    let ownerDestroyed = false;
    let peerDestroyed = false;
    try {
      owner = await awaitDeadline(mod.createAdapter(ctx), `${item.id}/wasm owner`);
      peer = await awaitDeadline(mod.createAdapter(ctx), `${item.id}/wasm peer`);
      buffer = await awaitDeadline(owner._sdk.bufferCreateCopy(new Uint8Array([1, 2, 3]), 4n), `${item.id}/wasm create`);
      await assert.rejects(
        () => peer._sdk.bufferGetSize(buffer),
        (error) => error?.code === -4
          && error?.name === 'OFSN_ERR_NOT_INITIALIZED'
          && error?.module === 'memory',
        '跨实例 Buffer 句柄必须拒绝',
      );
      await owner._sdk.bufferAppend(buffer, new Uint8Array([4]));
      await assert.rejects(
        () => owner._sdk.bufferAppend(buffer, new Uint8Array([5])),
        (error) => error?.code === -6
          && error?.name === 'OFSN_ERR_RESOURCE_EXHAUSTED'
          && error?.module === 'memory',
        'Buffer 容量上限必须 fail-closed',
      );
      await buffer.close();
      await buffer.close();
      buffer = null;
      survivor = await owner._sdk.bufferCreateCopy(new Uint8Array([7]), 1n);
      await owner._sdk.destroy();
      ownerDestroyed = true;
      await assert.rejects(
        () => owner._sdk.bufferGetSize(survivor),
        (error) => error?.code === -4
          && error?.name === 'OFSN_ERR_NOT_INITIALIZED'
          && error?.module === 'memory',
        'owner destroy 后句柄必须 fail-closed',
      );
      await survivor.close();
      survivor = null;
      addReceipt(item.id, adapter, 0);
    } finally {
      if (owner && !ownerDestroyed) await owner._sdk.destroy();
      if (peer && !peerDestroyed) {
        await peer._sdk.destroy();
        peerDestroyed = true;
      }
    }
  }
}

async function runCollectionsResource(item) {
  const manifest = loadManifest('collections');
  for (const adapter of selectedFor(item)) {
    if (adapter === 'wasm') {
      const ownerEntry = await getAdapter('collections', adapter, manifest);
      const wasmModule = await loadAdapter('wasm');
      const peerHandle = await awaitDeadline(
        wasmModule.createAdapter(adapterContext('collections', manifest)),
        `${item.id}/wasm peer create`,
      );
      const owner = ownerEntry.handle._sdk;
      const peer = peerHandle._sdk;
      let value;
      let limitedList;
      try {
        value = await awaitDeadline(owner.valueCreate(8, 1n, new Uint8Array()), `${item.id}/wasm value`);
        limitedList = await awaitDeadline(owner.listCreate(8, 1n, 0n), `${item.id}/wasm list`);
        await owner.listAppend(limitedList, value);
        await assertErrorTuple(
          () => owner.listAppend(limitedList, value),
          { code: -2, name: 'OFSN_ERR_INVALID_ARG', module: 'collections' },
          `${item.id}/wasm maxEntries`,
        );
        await assertErrorTuple(
          () => peer.valueGetScalar(value),
          { code: -4, name: 'OFSN_ERR_NOT_INITIALIZED', module: 'collections' },
          `${item.id}/wasm cross-instance`,
        );
        await limitedList.close();
        await assertErrorTuple(
          () => owner.listGetSize(limitedList),
          { code: -4, name: 'OFSN_ERR_NOT_INITIALIZED', module: 'collections' },
          `${item.id}/wasm closed-handle`,
        );
        limitedList = null;
        await value.close();
        value = null;
        addReceipt(item.id, adapter, 0, 'resource-negative', 'wasm-resource');
      } finally {
        if (limitedList) await limitedList.close();
        if (value) await value.close();
        await wasmModule.destroyAdapter(peerHandle);
      }
      continue;
    }

    const executable = resolveOfslLayoutPath(outputLayout, `build/native/collections/${process.platform === 'win32' ? 'collections_typed_test.exe' : 'collections_typed_test'}`);
    assert.ok(existsSync(executable), `缺少 Collections typed C++ negative driver: ${executable}`);
    startedAdapters.add(adapter);
    const result = runOfslChecked({
      executable,
      args: ['--resource-negative'],
      cwd: repoRoot,
      deadline,
      label: `${item.id}/cpp`,
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    const match = output.match(/COLLECTIONS_TYPED_NEGATIVE checks=(\d+) failures=0/);
    assert.ok(match, 'Collections typed C++ resource negative 必须输出检查摘要');
    assert.ok(Number(match[1]) > 0, 'Collections typed C++ resource negative 必须至少执行一个检查');
    addReceipt(item.id, adapter, 0, 'resource-negative', 'cpp-typed-resource');
  }
}

function runPermissionContract(item) {
  const registry = loadErrorRegistry(repoRoot);
  assert.equal(registry.globalByCode.get(-9), 'OFSN_ERR_PERMISSION_DENIED');
  const activeModules = ['foundation', 'numeric', 'math', 'binary', 'memory', 'collections', 'time', 'deterministic_random', 'atomic', 'synchronization', 'execution'];
  const requiringMethods = [];
  for (const moduleName of activeModules) {
    const idlInfo = loadModuleIdl(repoRoot, `ofsl/idl/${moduleName}/${moduleName}.json`);
    for (const [method, info] of idlInfo.methods) {
      if (info.requires.length > 0) requiringMethods.push(`${moduleName}.${method}`);
    }
  }
  assert.deepEqual(requiringMethods, [], '当前 OFSTD 权限 contract 预期没有 requires 非空方法');
  for (const adapter of selectedFor(item)) {
    addReceipt(item.id, adapter, -9, 'permission-contract', 'contract');
  }
  console.log(`OFSTD_NEGATIVE_CONTRACT id=${item.id} permissionCode=-9 runtimeApplicable=false reason=OFSTD active IDL 无 requires 非空方法`);
}

function selectedFor(item) {
  return selectedAdapters.filter((adapter) => item.adapters.includes(adapter));
}

function expectedReceiptIds(cases) {
  const expected = new Set();
  for (const item of cases) {
    for (const adapter of selectedFor(item)) expected.add(`negative:${item.id}/${adapter}`);
  }
  return expected;
}

async function getAdapter(moduleName, adapter, manifest) {
  const key = `${moduleName}/${adapter}`;
  if (!adapterEntries.has(key)) {
    const mod = await loadAdapter(adapter);
    const handle = await awaitDeadline(mod.createAdapter(adapterContext(moduleName, manifest)), `${key} create`);
    adapterEntries.set(key, { mod, handle });
  }
  return adapterEntries.get(key);
}

async function loadAdapter(adapter) {
  const loader = adapterLoaders[adapter];
  assert.ok(loader, `未注册 active adapter: ${adapter}`);
  startedAdapters.add(adapter);
  return loader();
}

function adapterContext(moduleName, manifest) {
  if (!moduleContexts.has(moduleName)) {
    const path = resolve(tempDir, moduleName);
    mkdirSync(path, { recursive: true });
    moduleContexts.set(moduleName, createAdapterContext({
      repoRoot,
      module: moduleName,
      manifest,
      tempDir: path,
      deadline,
      outputLayout,
    }));
  }
  return moduleContexts.get(moduleName);
}

function normalizeThrownError(error, moduleName) {
  if (error && typeof error === 'object' && typeof error.code === 'number' && typeof error.name === 'string') {
    return { error: { code: error.code, name: error.name, module: error.module ?? moduleName } };
  }
  return normalizeError(error, moduleName);
}

function assertExpectedModule(actual, expected, moduleName, caseId, adapter) {
  if (!expected.error) return;
  assert.equal(actual.error?.module, moduleName, `[${caseId}/${adapter}] error.module 不一致`);
}

async function assertErrorTuple(operation, expected, label) {
  await assert.rejects(
    operation,
    (error) => error?.code === expected.code
      && error?.name === expected.name
      && error?.module === expected.module,
    `${label} 必须返回完整错误三元组`,
  );
}

function addReceipt(caseId, adapter, status, outcome = 'specified-negative', path = 'matrix-adapter') {
  const id = `negative:${caseId}/${adapter}`;
  receipts.add(id);
  console.log(`OFSTD_RECEIPT id=${id} path=${path} outcome=${outcome} status=${status} caseId=${id} ok=1`);
}

function checkDeadline(label) {
  assert.ok(deadline - Date.now() > 0, `${label} 超过全局 deadline`);
}

function runOfslChecked(spec) {
  return runChecked({
    ...spec,
    env: { ...layoutEnvironment, ...(spec.env ?? {}) },
  });
}

async function awaitDeadline(promise, label) {
  checkDeadline(label);
  const remaining = deadline - Date.now();
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} 超过全局 deadline`)), remaining);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
