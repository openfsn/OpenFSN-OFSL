import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { C_ABI_GLUE_PART_LIMIT_BYTES } from '../../scripts/generator/lib/c-abi-glue-sharding.mjs';
import { readGenerationObservationCorpus } from '../../scripts/generator/lib/generation-observation.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));

test('v2 C ABI glue 按同一函数计划确定性分片，主文件保持 Native 编译入口', (t) => {
  const outputRoot = mkdtempSync(resolve(repoRoot, 'temp', 'c-abi-glue-sharding-'));
  assert.equal(isInside(resolve(repoRoot, 'temp'), outputRoot), true);
  assert.equal(existsSync(resolve(outputRoot, 'ofsl/registry/modules.json')), false,
    '隔离输出目录不得复制或伪造第二份模块注册表');
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));

  const first = runGenerator({ outputRoot, candidateManifest: true });
  assert.deepEqual(first.failures, []);
  const observationIndexPath = resolve(outputRoot, 'reports/migrations/v2/generator-observation.json');
  const observationIndexText = readFileSync(observationIndexPath, 'utf8');
  assert.ok(Buffer.byteLength(observationIndexText, 'utf8') < 40_000,
    `generator observation index 必须小于40K，实际 ${Buffer.byteLength(observationIndexText, 'utf8')} bytes`);
  assert.equal(first.generationObservationIndex?.schemaVersion, 'ofsl-v2-generator-observation-index-5');
  assert.equal(first.generationObservationIndex?.modules.every((module) => (
    typeof module.module === 'string' && !Object.hasOwn(module, 'parts') && !Object.hasOwn(module, 'templateDigestMap')
  )), true, '主 observation index 只保留轻量模块清单，详情分片存盘');
  assert.equal(first.generationObservationIndex?.moduleManifestParts.every((part) => part.sizeBytes < 40_000), true,
    'module manifest 分片必须小于40K');
  const observationReadback = readGenerationObservationCorpus({ root: outputRoot });
  assert.equal(observationReadback.modules.every((module) => (
    Array.isArray(module.templateDigestMapPathIndexes)
      && !Object.hasOwn(module, 'templateDigestMap')
      && !Object.hasOwn(module, 'templateDigestMapPaths')
  )), true, 'module index 必须按下标引用顶层模板 digest map，禁止重复嵌入路径或摘要');
  assert.deepEqual(observationReadback.templateDigestMap, first.generationObservationIndex.templateDigestMap);
  assert.equal(observationReadback.rows.length, first.generationObservationIndex.rowCount);
  const firstCrypto = cAbiPlansFor(first, 'crypto_primitives');
  const firstParts = partPlans(firstCrypto);
  assert.equal(firstParts.length > 1, true, 'crypto_primitives 必须覆盖多 part 分片');
  assert.equal(firstCrypto.every((plan) => Buffer.byteLength(plan.text, 'utf8') < C_ABI_GLUE_PART_LIMIT_BYTES), true);
  assertAggregateIncludesParts(firstCrypto);
  assertGluePartStandardHeaders(first.artifactPlans);
  assertNativeSourceEntryRemainsPrimary();

  const snapshot = firstParts.map((plan) => ({ path: plan.relativeOutputPath, text: plan.text }));
  const stalePath = resolve(outputRoot, 'dist/cpp/crypto_primitives/crypto_primitives_c_api.part-999.cpp');
  writeFileSync(stalePath, 'stale\n', 'utf8');
  const staleCheck = runGenerator({ outputRoot, check: true });
  assert.equal(staleCheck.failures.some((failure) => failure.includes('过期分片')), true);

  const second = runGenerator({ outputRoot, candidateManifest: true });
  assert.deepEqual(second.failures, []);
  assert.equal(existsSync(stalePath), false);
  assert.deepEqual(
    partPlansFor(second, 'crypto_primitives').map((plan) => ({ path: plan.relativeOutputPath, text: plan.text })),
    snapshot,
    '同一 frozen IDL 必须得到相同 part 边界与内容',
  );
  assert.equal(second.generationObservationIndex?.aggregateDigest, first.generationObservationIndex?.aggregateDigest);
  assert.equal(second.generationArtifactIndex?.indexDigest, first.generationArtifactIndex?.indexDigest);

  const activeCheck = runGenerator({ outputRoot, check: true });
  assert.deepEqual(activeCheck.failures, []);
  const all = runGenerator({ outputRoot, allModules: true });
  assert.deepEqual(all.failures, []);
  const allCheck = runGenerator({ outputRoot, allModules: true, check: true });
  assert.deepEqual(allCheck.failures, []);
});

function cAbiPlansFor(result, moduleName) {
  return result.artifactPlans.filter((plan) => plan.moduleName === moduleName
    && /^dist[\\/]cpp[\\/].+_c_api(?:\.part-\d{3})?\.cpp$/.test(plan.relativeOutputPath));
}

function partPlans(plans) {
  return plans.filter((plan) => /_c_api\.part-\d{3}\.cpp$/.test(plan.relativeOutputPath));
}

function partPlansFor(result, moduleName) {
  return partPlans(cAbiPlansFor(result, moduleName));
}

function assertAggregateIncludesParts(plans) {
  const aggregate = plans.find((plan) => /_c_api\.cpp$/.test(plan.relativeOutputPath));
  assert.ok(aggregate, '缺少 C ABI 主聚合文件');
  for (const part of partPlans(plans)) {
    const name = part.relativeOutputPath.split(/[\\/]/).at(-1);
    assert.match(aggregate.text, new RegExp(`#include\\s+"${escapeRegex(name)}"`));
  }
}

function assertGluePartStandardHeaders(plans) {
  for (const part of partPlans(plans)) {
    if (!part.text.includes('std::numeric_limits')) continue;
    assert.match(part.text, /#include <cstddef>/, `${part.relativeOutputPath}: size_t guard 缺少 <cstddef>`);
    assert.match(part.text, /#include <cstdint>/, `${part.relativeOutputPath}: uint64_t guard 缺少 <cstdint>`);
    assert.match(part.text, /#include <limits>/, `${part.relativeOutputPath}: numeric_limits guard 缺少 <limits>`);
  }
}

function assertNativeSourceEntryRemainsPrimary() {
  const cmake = readFileSync(resolve(repoRoot, 'cmake/ofsl-native-plan.cmake'), 'utf8');
  assert.match(cmake, /cpp\/\$\{module_name\}\/\$\{module_name\}_c_api\.cpp/);
  assert.doesNotMatch(cmake, /_c_api\.part-/);
}

function isInside(root, target) {
  const relation = relative(resolve(root), resolve(target));
  return relation !== '' && relation !== '..' && !relation.startsWith(`..${sep}`);
}

function escapeRegex(value) {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}
