import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildSyncedManifest,
  pickComparableFields,
} from '../../scripts/matrix/manifest-sync-model.mjs';

const profile = {
  idl: 'ofsl/idl/fixture/fixture.json',
  sdkSurface: 'Fixture',
  matrix: {
    tier1: ['wasm', 'cpp'],
    tier2: [],
    suites: ['fixture'],
    vectorCoverage: 'complete',
    inputMaterializer: 'fixture-data.mjs',
  },
  build: {
    wasm: 'scripts/wasm/build-module-wasm.mjs',
    native: 'scripts/native/build-module-native.mjs',
  },
};

test('matrix 同步覆盖 registry 字段并保留模块局部声明', () => {
  const existing = {
    module: 'stale',
    idl: 'stale.json',
    sdkSurface: 'Stale',
    sequential: true,
    stateful: false,
    wasmSdkDelivery: { lane: 'fixture' },
    tier1: ['wasm'],
    tier2: ['cpp'],
    suites: ['stale'],
    vectorCoverage: 'partial',
    inputMaterializer: 'stale-fixture.mjs',
    build: { wasm: 'stale-wasm', native: 'stale-native' },
    adapters: { retired: { packageDir: 'dist/retired/fixture' } },
    localAdapters: { fixture: 'tests/fixtures/fixture-adapter.mjs' },
  };

  assert.deepEqual(buildSyncedManifest('fixture', profile, existing), {
    module: 'fixture',
    idl: 'ofsl/idl/fixture/fixture.json',
    sdkSurface: 'Fixture',
    sequential: true,
    stateful: false,
    wasmSdkDelivery: { lane: 'fixture' },
    tier1: ['wasm', 'cpp'],
    tier2: [],
    suites: ['fixture'],
    vectorCoverage: 'complete',
    inputMaterializer: 'fixture-data.mjs',
    build: {
      wasm: 'scripts/wasm/build-module-wasm.mjs',
      native: 'scripts/native/build-module-native.mjs',
    },
    localAdapters: { fixture: 'tests/fixtures/fixture-adapter.mjs' },
  });
});

test('matrix check 比较 vectorCoverage 与 sdkSurface 漂移', () => {
  const comparable = pickComparableFields({
    module: 'fixture',
    idl: profile.idl,
    sdkSurface: profile.sdkSurface,
    tier1: profile.matrix.tier1,
    tier2: profile.matrix.tier2,
    suites: profile.matrix.suites,
    vectorCoverage: profile.matrix.vectorCoverage,
    inputMaterializer: profile.matrix.inputMaterializer,
    build: profile.build,
    sequential: true,
  });

  assert.deepEqual(comparable, {
    module: 'fixture',
    idl: profile.idl,
    sdkSurface: profile.sdkSurface,
    tier1: ['wasm', 'cpp'],
    tier2: [],
    suites: ['fixture'],
    vectorCoverage: 'complete',
    inputMaterializer: 'fixture-data.mjs',
    build: profile.build,
  });
});

test('registry 未声明输入物化器时同步移除旧 manifest 声明', () => {
  const profileWithoutMaterializer = {
    ...profile,
    matrix: {
      ...profile.matrix,
      inputMaterializer: undefined,
    },
  };
  const synced = buildSyncedManifest('fixture', profileWithoutMaterializer, {
    module: 'fixture',
    idl: profile.idl,
    inputMaterializer: 'stale-fixture.mjs',
  });
  assert.equal(Object.hasOwn(synced, 'inputMaterializer'), false);
});

test('OFSTD aggregate 同步不擅自增加 unit sdkSurface', () => {
  const existing = {
    module: 'foundation',
    idl: 'ofsl/idl/foundation/foundation.json',
    sdkSurface: 'StaleFoundation',
    tier1: ['wasm', 'cpp'],
    tier2: [],
    suites: ['foundation'],
    vectorCoverage: 'partial',
    build: profile.build,
  };
  const aggregateMatrix = {
    tier1: ['wasm', 'cpp'],
    tier2: [],
    suites: ['foundation', 'numeric'],
    vectorCoverage: 'complete',
  };

  const synced = buildSyncedManifest('foundation', profile, existing, aggregateMatrix);
  assert.equal(Object.hasOwn(synced, 'sdkSurface'), false);
  assert.equal(synced.vectorCoverage, 'complete');
  assert.deepEqual(synced.suites, ['foundation', 'numeric']);
});
