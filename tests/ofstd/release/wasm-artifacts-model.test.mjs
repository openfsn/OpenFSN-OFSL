import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';

import {
  expectedWasmArtifactSpecs,
  inspectWasmArtifacts,
  validateWasmExports,
  validateWasmReleaseReceipt,
  wasmReceiptPath,
} from '../../../scripts/release/lib/wasm-artifacts.mjs';
import { expectedArtifacts } from '../../../scripts/release/build-manifest.mjs';

const UNITS = ['foundation', 'numeric'];
const COMMIT = 'a'.repeat(40);
const HASH = 'b'.repeat(64);
const CONFIG = {
  contractUnits: UNITS,
  activeTargets: ['cpp_sdk', 'ts'],
  frozenTargets: ['java', 'node', 'php', 'python'],
};
const coverageFixture = {
  level: 'full-vector',
  foundation: 3,
  vectorCorpus: 7,
  collections: 2,
  execution: 1,
  total: 13,
  multiWasmIsolation: 4,
  skipped: { vectorCorpus: 2, total: 2 },
};

test('expectedWasmArtifactSpecs 为每个 OFSTD unit 强制覆盖 wasm、JS glue 与 exports.cmake', () => {
  const specs = expectedWasmArtifactSpecs({ units: UNITS });
  assert.deepEqual(specs.map((spec) => spec.path), [
    'dist/wasm/foundation/foundation.wasm',
    'dist/wasm/foundation/foundation.js',
    'dist/wasm/foundation/exports.cmake',
    'dist/wasm/numeric/numeric.wasm',
    'dist/wasm/numeric/numeric.js',
    'dist/wasm/numeric/exports.cmake',
  ]);
  assert.ok(specs.every((spec) => spec.platform === 'web' && spec.arch === 'wasm32'));
});

test('inspectWasmArtifacts 对缺失、空文件和无效 SHA-256 fail-closed', () => {
  const specs = expectedWasmArtifactSpecs({ units: ['foundation'] });
  const byPath = new Map([
    [specs[0].path, { exists: false }],
    [specs[1].path, { exists: true, sizeBytes: 0, sha256: HASH }],
    [specs[2].path, { exists: true, sizeBytes: 12, sha256: 'not-a-hash' }],
  ]);
  const result = inspectWasmArtifacts(specs, (path) => byPath.get(path) ?? { exists: false });
  assert.deepEqual(result.artifacts, []);
  assert.match(result.failures.join('\n'), /artifact 缺失：dist\/wasm\/foundation\/foundation\.wasm/);
  assert.match(result.failures.join('\n'), /artifact sizeBytes 无效：dist\/wasm\/foundation\/foundation\.js/);
  assert.match(result.failures.join('\n'), /artifact sha256 无效：dist\/wasm\/foundation\/exports\.cmake/);
});

test('validateWasmExports 必须证明 exports.cmake 与实际 binary exports 精确一致', () => {
  const good = validateWasmExports({
    unit: 'numeric',
    cmakeExports: ['_ofsn_numeric_create', '_ofsn_free'],
    binaryExports: ['ofsn_numeric_create', 'ofsn_free'],
  });
  assert.deepEqual(good, []);

  const failures = validateWasmExports({
    unit: 'numeric',
    cmakeExports: ['_ofsn_numeric_create', '_ofsn_free'],
    binaryExports: ['ofsn_numeric_create'],
  });
  assert.match(failures.join('\n'), /numeric.*exports.*缺失/);
});

test('validateWasmExports 允许 Emscripten free 辅助导出但不放宽合同缺失', () => {
  const withAuxiliaryFree = validateWasmExports({
    unit: 'memory_buffer',
    cmakeExports: ['_ofsn_memory_bytes_copy', '_ofsn_free'],
    binaryExports: ['ofsn_memory_bytes_copy', 'ofsn_free', 'free'],
  });
  assert.deepEqual(withAuxiliaryFree, []);

  const missingContractFree = validateWasmExports({
    unit: 'memory_buffer',
    cmakeExports: ['_ofsn_memory_bytes_copy', '_ofsn_free'],
    binaryExports: ['ofsn_memory_bytes_copy', 'free'],
  });
  assert.match(missingContractFree.join('\n'), /ofsn_free/);
});

test('validateWasmReleaseReceipt 绑定版本、commit、target 边界、浏览器未验证上限和完整 artifacts', () => {
  const specs = expectedWasmArtifactSpecs({ units: ['foundation'] });
  const goodReceipt = {
    receiptType: 'wasm-artifacts-receipt',
    status: 'GO',
    version: '1.0.0',
    module: 'ofstd',
    canonicalModule: 'foundation',
    commit: COMMIT,
    worktreeStatus: '',
    finalCommit: COMMIT,
    finalWorktreeStatus: '',
    units: UNITS,
    activeTargets: ['cpp_sdk', 'ts'],
    frozenTargetsNotStartedByDefault: ['java', 'node', 'php', 'python'],
    browser: {
      chromium: { status: 'passed', coverageLevel: 'full-vector', coverage: coverageFixture },
      firefox: { status: 'passed', coverageLevel: 'full-vector', coverage: coverageFixture },
      'safari-equivalent': { status: 'passed', engine: 'webkit', equivalentFor: 'safari', coverageLevel: 'full-vector', coverage: coverageFixture },
    },
    wasmCheck: { lane: 'wasm', vectors: {}, collections: {}, execution: 1, activeTargets: ['cpp_sdk', 'ts'], frozenTargetsNotStartedByDefault: CONFIG.frozenTargets },
    parityCheck: { lane: 'parity', foundationMemoryIsolation: true, vectors: {}, collections: {}, execution: 1, activeTargets: ['cpp_sdk', 'ts'], frozenTargetsNotStartedByDefault: CONFIG.frozenTargets },
    glue: UNITS.map((unit) => ({ unit, factory: 'default', linearMemoryBytes: 65536 })),
    browserCoverageLevel: 'full-vector',
    browserCoverage: coverageFixture,
    browserFullCapabilityStatus: 'passed',
    artifacts: specs.map((spec) => ({ ...spec, sha256: HASH, sizeBytes: 12 })),
    exports: UNITS.map((unit) => ({ unit, cmake: ['ofsn_alloc'], binary: ['ofsn_alloc'] })),
  };
  assert.deepEqual(validateWasmReleaseReceipt(goodReceipt, {
    version: '1.0.0',
    commit: COMMIT,
    expectedArtifactPaths: specs.map((spec) => spec.path),
    expectedUnits: UNITS,
    configuration: CONFIG,
  }), []);

  const incompleteCoverage = structuredClone(goodReceipt);
  incompleteCoverage.browser.firefox.coverage.vectorCorpus = 99;
  assert.match(validateWasmReleaseReceipt(incompleteCoverage, {
    version: '1.0.0',
    commit: COMMIT,
    expectedArtifactPaths: specs.map((spec) => spec.path),
    expectedUnits: UNITS,
    configuration: CONFIG,
  }).join('\n'), /full-vector|coverage|vectorCorpus/);

  const blockedReceipt = { ...goodReceipt, browserFullCapabilityStatus: 'blocked' };
  assert.match(validateWasmReleaseReceipt(blockedReceipt, {
    version: '1.0.0',
    commit: COMMIT,
    expectedArtifactPaths: specs.map((spec) => spec.path),
    expectedUnits: UNITS,
    configuration: CONFIG,
  }).join('\n'), /full-capability/);

  const badReceipt = {
    receiptType: 'wasm-artifacts-receipt',
    status: 'GO',
    ...goodReceipt,
    commit: '0'.repeat(40),
    activeTargets: ['node'],
    artifacts: goodReceipt.artifacts.slice(1),
    browser: { chromium: { status: 'not-verified' } },
  };
  const failures = validateWasmReleaseReceipt(badReceipt, {
    version: '1.0.0',
    commit: COMMIT,
    expectedArtifactPaths: specs.map((spec) => spec.path),
    expectedUnits: UNITS,
    configuration: CONFIG,
  });
  assert.match(failures.join('\n'), /commit 不匹配或无效/);
  assert.match(failures.join('\n'), /active targets 未绑定唯一 SDK target registry/);
  assert.match(failures.join('\n'), /artifact 缺失：dist\/wasm\/foundation\/foundation\.wasm/);
  assert.match(failures.join('\n'), /chromium required browser 未通过/);
});

test('validateWasmReleaseReceipt 拒绝重复或额外 unit、缺少 required evidence 和 Firefox/Safari 未验证', () => {
  const specs = expectedWasmArtifactSpecs({ units: UNITS });
  const receipt = {
    receiptType: 'wasm-artifacts-receipt',
    status: 'GO',
    version: '1.0.0', module: 'ofstd', canonicalModule: 'foundation', commit: COMMIT, worktreeStatus: '',
    units: ['foundation', 'foundation'], activeTargets: CONFIG.activeTargets,
    frozenTargetsNotStartedByDefault: CONFIG.frozenTargets,
    browser: { chromium: { status: 'passed', coverageLevel: 'full-vector', coverage: coverageFixture }, firefox: { status: 'not-verified' }, 'safari-equivalent': { status: 'passed', engine: 'webkit', equivalentFor: 'safari', coverageLevel: 'full-vector', coverage: coverageFixture } },
    artifacts: specs.map((spec) => ({ ...spec, sha256: HASH, sizeBytes: 12 })),
    exports: [{ unit: 'foundation', cmake: ['ofsn_alloc'], binary: ['ofsn_alloc'] }, { unit: 'extra', cmake: [], binary: [] }],
  };
  const failures = validateWasmReleaseReceipt(receipt, {
    version: '1.0.0', commit: COMMIT, expectedArtifactPaths: specs.map((spec) => spec.path),
    expectedUnits: CONFIG.contractUnits, configuration: CONFIG,
  });
  assert.match(failures.join('\n'), /units.*精确|重复|额外/);
  assert.match(failures.join('\n'), /wasmCheck.*缺失/);
  assert.match(failures.join('\n'), /parityCheck.*缺失/);
  assert.match(failures.join('\n'), /glue.*覆盖/);
  assert.match(failures.join('\n'), /Firefox.*required|Safari|not-verified/);
});

test('wasmReceiptPath 严格拒绝非 SemVer 和路径穿越', () => {
  assert.throws(() => wasmReceiptPath({ version: '../1.0.0' }), /SemVer|version/);
  assert.throws(() => wasmReceiptPath({ version: '1.0' }), /SemVer|version/);
});

test('wasmReceiptPath 只落在 OFSTD release wasm staging 目录', () => {
  assert.equal(
    wasmReceiptPath({ version: '1.0.0' }),
    'temp/ofstd-release/1.0.0/wasm/wasm-artifacts-receipt.json',
  );
});

test('OFSTD artifact manifest 必须覆盖每个 unit 的 wasm、JS glue 与 exports.cmake', () => {
  const version = readRepositoryVersion();
  const registry = JSON.parse(readFileSync(new URL('../../../ofsl/registry/modules.json', import.meta.url), 'utf8'));
  const actual = new Set(expectedArtifacts(version, { moduleName: 'ofstd' }).map((artifact) => artifact.path));
  for (const spec of expectedWasmArtifactSpecs({ units: UNITS })) {
    assert.equal(actual.has(spec.path), true, `manifest 缺少 WASM 资产：${spec.path}`);
  }
  for (const unit of registry.sdkCompositions.ofstd.contractUnits) {
    for (const suffix of [`${unit}.wasm`, `${unit}.js`, 'exports.cmake']) {
      assert.equal(actual.has(`dist/wasm/${unit}/${suffix}`), true, `manifest 缺少 OFSTD 资产：dist/wasm/${unit}/${suffix}`);
    }
  }
});
