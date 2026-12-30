import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { resolve } from 'node:path';

import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { repoRoot } from './prerequisite-model.mjs';
import {
  assertSurfaceInventoryCurrent,
  assertSurfaceInventoryMatchesExpected,
  buildCoreBindingEvidence,
  buildSurfaceInventory,
  decodeSurfaceInventoryArchive,
  encodeSurfaceInventoryArchive,
  loadSurfaceInventoryArchive,
  MAX_PERSISTED_FILE_BYTES,
  SURFACE_ARCHIVE_DIRECTORY,
  validateSurfaceInventory,
} from './surface-inventory-model.mjs';

const prerequisite = JSON.parse(readFileSync(
  resolve(repoRoot, 'tests/ofstd/contracts/prerequisite-freeze.json'),
  'utf8',
));
const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const baselineInventory = buildSurfaceInventory(prerequisite);
const baselineArchive = encodeSurfaceInventoryArchive(baselineInventory);

function currentInventory() {
  return clone(baselineInventory);
}

function withTempCliFixture(run) {
  const root = resolve(repoRoot, 'temp', `surface-inventory-${process.pid}-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  try {
    return run(root);
  } finally {
    const relative = root.slice(resolve(repoRoot, 'temp').length);
    assert.ok(relative.startsWith('\\') || relative.startsWith('/'), `临时目录越界：${root}`);
    rmSync(root, { recursive: true, force: false });
  }
}

function runChecker(indexPath) {
  return spawnSync(process.execPath, [
    resolve(repoRoot, 'tests/ofstd/contracts/check-surface-inventory.mjs'),
    '--index',
    indexPath,
  ], { cwd: repoRoot, encoding: 'utf8', shell: false });
}

function emitContextFor(unitName) {
  const module = registry.modules[unitName];
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(readFileSync(resolve(repoRoot, module.idl), 'utf8')),
    requestedModuleName: unitName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: registry.sdkCompositions.ofstd.sdkTargets,
    coreBinding: module.coreBinding,
    deliveryProfile: module.deliveryProfile,
  }, failures);
  assert.deepEqual(failures, [], `${unitName} emit context 失败`);
  return context;
}

test('surface inventory 当前冻结输入可严格重建', () => {
  const inventory = currentInventory();
  assert.doesNotThrow(() => assertSurfaceInventoryCurrent(inventory));
});

test('resource inventory 排除旧 context glue，只记录当前 Core anchor', () => {
  const resourceUnit = baselineInventory.units.find((unit) => unit.resources.length > 0);
  const resource = resourceUnit.resources[0];
  assert.equal('lifecycleSemantics' in resource, false);
  assert.equal('lifecycleEvidence' in resource, false);
  assert.equal('destroyRaceMapping' in resource, false);
  const functionWithBinding = baselineInventory.units.find((unit) => unit.functions.length > 0).functions[0];
  assert.equal(functionWithBinding.coreBinding.mode, 'generated_core_anchor');
  assert.equal(functionWithBinding.coreBinding.branch, 'generated_core_anchor');
  assert.equal(typeof functionWithBinding.coreBinding.glueBodySha256, 'string');
  assert.ok(functionWithBinding.coreBinding.coreCall);
  const resourceContext = emitContextFor(resourceUnit.name);
  const resourceModel = resourceContext.resourceModels.find((item) => item.name === resource.name);
  assert.ok(resourceModel);
  for (const field of [
    'resourceCppGlueStructs', 'resourceCppGlueRegistryMembers', 'resourceDestroyCleanup',
    'resourceDestroyStatus', 'coreCallbackRuntimeBase', 'coreCallbackRuntimeConstructor',
    'coreCallbackRuntimeMethods', 'callbackEnvelopeTombstone', 'callbackEnvelopeReleaseDeclaration',
    'callbackEnvelopeReleaseCommit', 'resourceCleanupStatus',
  ]) {
    assert.equal(field in resourceContext, false, `context 不得暴露过时字段 ${field}`);
  }
  const currentFunction = resourceContext.functions.find((item) => item.name === resource.lifecycle.create);
  const currentBinding = buildCoreBindingEvidence(currentFunction, resourceContext);
  const alteredFunction = {
    ...currentFunction,
    cAbi: {
      ...currentFunction.cAbi,
      glueBody: currentFunction.cAbi.glueBody.replace(currentBinding.coreCall, 'ofsl::broken::target()'),
    },
  };
  assert.throws(() => buildCoreBindingEvidence(alteredFunction, resourceContext), /核心调用/);
});

test('真实 CLI 缺 index RED 且默认入口 GREEN', () => {
  withTempCliFixture((root) => {
    const missing = resolve(root, 'missing-surface-inventory.json');
    const red = runChecker(missing);
    assert.equal(red.status, 1);
    assert.match(`${red.stdout}\n${red.stderr}`, /缺少机器可读公开面清单/);
  });
  const green = spawnSync(process.execPath, [resolve(repoRoot, 'tests/ofstd/contracts/check-surface-inventory.mjs')], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(green.status, 0, `${green.stdout}\n${green.stderr}`);
});

test('temp archive stale extra part 必须被真实 CLI 拒绝', () => {
  withTempCliFixture((root) => {
    const indexPath = resolve(root, 'surface-inventory.json');
    const index = JSON.parse(readFileSync(resolve(repoRoot, 'tests/ofstd/contracts/surface-inventory.json'), 'utf8'));
    copyFileSync(resolve(repoRoot, 'tests/ofstd/contracts/surface-inventory.json'), indexPath);
    const partRoot = resolve(root, 'surface-inventory');
    mkdirSync(partRoot, { recursive: true });
    for (const part of index.parts) copyFileSync(resolve(repoRoot, part.path), resolve(partRoot, part.path.split('/').at(-1)));
    writeFileSync(resolve(partRoot, 'part-9999.jsonl'), '{"stale":true}\n', 'utf8');
    const result = runChecker(indexPath);
    assert.equal(result.status, 1);
    assert.match(`${result.stdout}\n${result.stderr}`, /未登记或缺失/);
  });
});

test('每个冻结输入组的哈希或内容篡改均 fail-closed', () => {
  const inventory = currentInventory();
  for (const [group, entries] of Object.entries(inventory.prerequisite.frozenInputGroups)) {
    const tampered = clone(inventory);
    tampered.prerequisite.frozenInputGroups[group][0].sha256 = '0'.repeat(64);
    assert.throws(() => assertSurfaceInventoryMatchesExpected(tampered, baselineInventory), /漂移|SHA-256/,
      `${group} 哈希篡改必须失败`);
    assert.ok(entries.length > 0, `${group} 不应为空`);
  }
  const contentTampered = clone(inventory);
  contentTampered.units[0].globalSymbols[0].name = 'ofsn_fake_alloc';
  assert.throws(() => assertSurfaceInventoryMatchesExpected(contentTampered, baselineInventory), /漂移|映射/);
});

test('active target 被篡改或混入 frozen target 必须失败', () => {
  const inventory = currentInventory();
  const replaced = clone(inventory);
  replaced.activeSdkTargets = ['cpp_sdk'];
  assert.throws(() => validateSurfaceInventory(replaced), /active ts\/cpp_sdk/);
  const frozen = clone(inventory);
  frozen.activeSdkTargets = ['ts', 'cpp_sdk', 'node'];
  assert.throws(() => validateSurfaceInventory(frozen), /active ts\/cpp_sdk/);
});

test('函数、类型与 canonical C symbol 重复必须失败', () => {
  const inventory = currentInventory();
  const module = inventory.units.find((unit) => unit.functions.length > 1);
  const duplicateFunction = clone(inventory);
  duplicateFunction.units.find((unit) => unit.name === module.name).functions[1].key = module.functions[0].key;
  assert.throws(() => validateSurfaceInventory(duplicateFunction), /重复 function key/);
  const duplicateType = clone(inventory);
  const typed = duplicateType.units.find((unit) => unit.types.length > 1);
  typed.types[1].key = typed.types[0].key;
  assert.throws(() => validateSurfaceInventory(duplicateType), /重复 type key/);
  const duplicateSymbol = clone(inventory);
  const symbolUnit = duplicateSymbol.units.find((unit) => unit.functions.length > 1);
  symbolUnit.functions[1].cSymbol = symbolUnit.functions[0].cSymbol;
  assert.throws(() => validateSurfaceInventory(duplicateSymbol), /重复 canonical C symbol/);
});

test('resource 生命周期与 threadSafe 篡改必须失败', () => {
  const inventory = currentInventory();
  const unit = inventory.units.find((item) => item.resources.length > 0);
  const lifecycle = clone(inventory);
  lifecycle.units.find((item) => item.name === unit.name).resources[0].lifecycle.create = 'fakeCreate';
  assert.throws(() => assertSurfaceInventoryMatchesExpected(lifecycle, baselineInventory), /漂移/);
  const threadSafe = clone(inventory);
  threadSafe.units.find((item) => item.name === unit.name).resources[0].concurrentAccess.basis = 'method name inference';
  assert.throws(() => validateSurfaceInventory(threadSafe), /不得从方法名推断/);
});

test('Foundation capability 与 global error 篡改必须失败', () => {
  const inventory = currentInventory();
  const capability = clone(inventory);
  capability.units[0].capabilities[0].id = 999;
  assert.throws(() => assertSurfaceInventoryMatchesExpected(capability, baselineInventory), /漂移/);
  const error = clone(inventory);
  error.units[0].errors[0].code = 999;
  assert.throws(() => assertSurfaceInventoryMatchesExpected(error, baselineInventory), /漂移/);
});

test('Foundation 非 header 投影、type C ABI 与 coreBinding 篡改必须失败', () => {
  const inventory = currentInventory();
  const foundationProjection = clone(inventory);
  foundationProjection.units[0].globalSymbols[0].mappings.runtime.sha256 = '0'.repeat(64);
  assert.throws(() => validateSurfaceInventory(foundationProjection), /SHA-256/);
  const typeCAbi = clone(inventory);
  const typed = typeCAbi.units.find((unit) => unit.types.some((type) => type.kind === 'enum'));
  typed.types.find((type) => type.kind === 'enum').cAbi.mapping.sha256 = '0'.repeat(64);
  assert.throws(() => validateSurfaceInventory(typeCAbi), /SHA-256/);
  const coreBinding = clone(inventory);
  coreBinding.units[0].coreBinding = 'method_value';
  assert.throws(() => validateSurfaceInventory(coreBinding), /coreBinding 无效/);
});

test('surface archive JSONL 可确定性 round-trip', () => {
  const decoded = decodeSurfaceInventoryArchive(
    baselineArchive.index,
    baselineArchive.parts.map((part) => part.content),
  );
  assert.deepEqual(decoded, baselineInventory);
  const parts = new Map(baselineArchive.parts.map((part) => [part.path, part.content]));
  assert.deepEqual(loadSurfaceInventoryArchive(baselineArchive.index, (path) => parts.get(path)), baselineInventory);
});

test('surface archive index、part 篡改或缺失必须 fail-closed，落盘文件必须小于 40K', () => {
  const parts = new Map(baselineArchive.parts.map((part) => [part.path, part.content]));
  const indexHashTampered = clone(baselineArchive.index);
  indexHashTampered.parts[0].sha256 = '0'.repeat(64);
  assert.throws(() => loadSurfaceInventoryArchive(indexHashTampered, (path) => parts.get(path)), /SHA-256/);
  const partMissing = clone(baselineArchive.index);
  assert.throws(() => loadSurfaceInventoryArchive(partMissing, (path) => {
    if (path === partMissing.parts[0].path) throw new Error('archive part missing');
    return parts.get(path);
  }), /missing/);
  const partTampered = clone(baselineArchive.index);
  assert.throws(() => loadSurfaceInventoryArchive(partTampered, (path) => `${parts.get(path)} `), /字节数|SHA-256/);

  const indexPath = resolve(repoRoot, 'tests/ofstd/contracts/surface-inventory.json');
  assert.ok(Buffer.byteLength(readFileSync(indexPath, 'utf8'), 'utf8') < MAX_PERSISTED_FILE_BYTES);
  const diskParts = readdirSync(resolve(repoRoot, SURFACE_ARCHIVE_DIRECTORY))
    .filter((name) => /^part-\d+\.jsonl$/.test(name));
  assert.deepEqual(diskParts.sort(), baselineArchive.index.parts.map((part) => part.path.split('/').at(-1)).sort());
  for (const name of diskParts) {
    const source = readFileSync(resolve(repoRoot, SURFACE_ARCHIVE_DIRECTORY, name), 'utf8');
    assert.ok(Buffer.byteLength(source, 'utf8') < MAX_PERSISTED_FILE_BYTES, `${name} 超过 40K`);
  }
});
