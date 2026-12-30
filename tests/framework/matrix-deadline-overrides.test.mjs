import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { validateJsonAgainstSchema } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  resolveScopedAdapterDeadline,
  resolveVectorAdapterDeadlines,
} from './matrix-runner.mjs';
import {
  buildSyncedManifest,
  pickComparableFields,
} from '../../scripts/matrix/manifest-sync-model.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const manifestPath = resolve(repoRoot, 'tests/modules/config/matrix.manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const manifestSchema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/matrix-manifest.v1.schema.json'), 'utf8'));
const moduleRegistry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
const moduleRegistrySchema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/modules.v1.schema.json'), 'utf8'));
const vectors = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/config/vectors/core.json'), 'utf8'));
const deadlines = { 'config-budget-boundaries': { cpp: 30000 } };

test('registry schema limits vector adapter deadlines to Config', () => {
  assert.deepEqual(moduleRegistry.modules.config.matrix.vectorAdapterDeadlinesMs, deadlines);
  assert.deepEqual(validateJsonAgainstSchema(moduleRegistry, moduleRegistrySchema), []);

  const nonConfigDeadline = structuredClone(moduleRegistry);
  nonConfigDeadline.modules.crypto_primitives.matrix.vectorAdapterDeadlinesMs = deadlines;
  assert.notDeepEqual(validateJsonAgainstSchema(nonConfigDeadline, moduleRegistrySchema), []);

  const missingMatrix = structuredClone(moduleRegistry);
  delete missingMatrix.modules.crypto_primitives.matrix;
  assert.ok(validateJsonAgainstSchema(missingMatrix, moduleRegistrySchema)
    .some((failure) => failure.includes('missing required property matrix')));

  const nonObjectModule = structuredClone(moduleRegistry);
  nonObjectModule.modules.crypto_primitives = 'not-a-module';
  assert.ok(validateJsonAgainstSchema(nonObjectModule, moduleRegistrySchema)
    .some((failure) => failure.includes('expected type object')));
});

test('Config 预算向量的 C++ deadline 由 registry 同步且 schema 严格限界', () => {
  const registryProfile = {
    idl: manifest.idl,
    sdkSurface: manifest.sdkSurface,
    matrix: {
      tier1: manifest.tier1,
      tier2: manifest.tier2,
      suites: manifest.suites,
      vectorCoverage: 'stateful',
      inputMaterializer: 'config-fixtures.mjs',
      vectorAdapterDeadlinesMs: deadlines,
    },
    build: manifest.build,
  };
  const synced = buildSyncedManifest('config', registryProfile, manifest);
  assert.deepEqual(synced.vectorAdapterDeadlinesMs, deadlines);
  assert.deepEqual(pickComparableFields(synced).vectorAdapterDeadlinesMs, deadlines);
  assert.deepEqual(validateJsonAgainstSchema(synced, manifestSchema), []);
  const withoutPolicy = buildSyncedManifest('config', {
    ...registryProfile,
    matrix: { ...registryProfile.matrix, vectorAdapterDeadlinesMs: undefined },
  }, { ...manifest, vectorAdapterDeadlinesMs: deadlines });
  assert.equal(Object.hasOwn(withoutPolicy, 'vectorAdapterDeadlinesMs'), false);
  assert.equal(Object.hasOwn(pickComparableFields(withoutPolicy), 'vectorAdapterDeadlinesMs'), false);
  assert.throws(() => buildSyncedManifest('crypto_primitives', registryProfile, manifest), /仅允许 Config/u);

  const invalidPolicies = [
    { 'unknown-vector': { cpp: 30000 } },
    { 'config-budget-boundaries': { unknown: 30000 } },
    { 'config-budget-boundaries': { cpp: 500 } },
    { 'config-budget-boundaries': { cpp: 30001 } },
  ];
  for (const vectorAdapterDeadlinesMs of invalidPolicies) {
    assert.notDeepEqual(
      validateJsonAgainstSchema({ ...synced, vectorAdapterDeadlinesMs }, manifestSchema),
      [],
    );
  }

  const otherModule = { ...synced, module: 'crypto_primitives', idl: 'ofsl/idl/crypto_primitives/crypto_primitives.json' };
  assert.notDeepEqual(validateJsonAgainstSchema(otherModule, manifestSchema), []);
});

test('runner 对 deadline 向量与 adapter fail-closed 校验且无声明保持默认', () => {
  const manifestWithoutPolicy = { ...manifest };
  delete manifestWithoutPolicy.vectorAdapterDeadlinesMs;
  assert.equal(resolveVectorAdapterDeadlines(manifestWithoutPolicy, vectors, ['wasm', 'cpp']).size, 0);
  const configured = resolveVectorAdapterDeadlines(
    { ...manifest, vectorAdapterDeadlinesMs: deadlines },
    vectors,
    ['wasm', 'cpp'],
  );
  assert.equal(configured.get('config-budget-boundaries').get('cpp'), 30000);

  assert.throws(() => resolveVectorAdapterDeadlines(
    { ...manifest, vectorAdapterDeadlinesMs: { 'unknown-vector': { cpp: 30000 } } },
    vectors,
    ['wasm', 'cpp'],
  ), /未知向量/u);
  assert.throws(() => resolveVectorAdapterDeadlines(
    { ...manifest, vectorAdapterDeadlinesMs: { 'config-budget-boundaries': { unknown: 30000 } } },
    vectors,
    ['wasm', 'cpp'],
  ), /未注册 adapter/u);
  assert.throws(() => resolveVectorAdapterDeadlines(
    { ...manifest, vectorAdapterDeadlinesMs: { 'config-budget-boundaries': { wasm: 30000 } } },
    vectors,
    ['wasm', 'cpp'],
  ), /只允许绑定 config-budget-boundaries\/cpp/u);
  assert.throws(() => resolveVectorAdapterDeadlines(
    { ...manifest, vectorAdapterDeadlinesMs: { 'config-budget-boundaries': { cpp: 30001 } } },
    vectors,
    ['wasm', 'cpp'],
  ), /501\.\.30000/u);
});

test('Config deadline 受 CLI 阶段绝对期限约束且不会扩大总预算', () => {
  const now = 1000;
  assert.equal(resolveScopedAdapterDeadline(9000, 30000, now), 9000);
  assert.equal(resolveScopedAdapterDeadline(undefined, 30000, now), 31000);
  assert.equal(resolveScopedAdapterDeadline(9000, undefined, now), 9000);
  assert.equal(resolveScopedAdapterDeadline(undefined, undefined, now), undefined);
});
