import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';

import * as wasmChecker from '../../tests/ofstd/release/check-wasm-artifacts.mjs';
import * as auditReport from '../../scripts/release/build-audit-report.mjs';
import { ofstdReleaseConfiguration } from '../../scripts/release/lib/release-binding.mjs';
import {
  expectedWasmArtifactSpecs,
  validateWasmReleaseReceipt,
} from '../../scripts/release/lib/wasm-artifacts.mjs';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveReleaseOutputLayout } from '../../scripts/release/lib/ofsl-release-layout.mjs';
import { repoRoot } from '../../scripts/release/lib/release-utils.mjs';
import { ofstdReleaseUnits } from '../../scripts/release/module-profiles.mjs';
import { createWasmFunctionExports } from './wasmFixtures.mjs';

const fixtureRoot = resolve(repoRoot, 'temp/release-wasm-layout-fix');
const fixtureRoots = new Set();
const version = '2.0.0';
const commit = 'a'.repeat(40);
const coverage = {
  level: 'full-vector',
  foundation: 3,
  vectorCorpus: 7,
  collections: 2,
  execution: 1,
  total: 13,
  multiWasmIsolation: 4,
  skipped: { vectorCorpus: 2, total: 2 },
};

test.before(() => {
  mkdirSync(fixtureRoot, { recursive: true });
  const readmePath = resolve(fixtureRoot, 'README.md');
  if (!existsSync(readmePath)) {
    try {
      writeFileSync(readmePath, '本目录由 wasmReleaseOutputLayout.test.mjs 独占使用，测试结束后清理其自建子目录。\n', {
        encoding: 'utf8',
        flag: 'wx',
      });
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
  }
});

test.after(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

test('WASM receipt authority 回读候选物理制品并保留逻辑 artifact 路径', () => {
  const { layout } = createFixture('authority');
  const configuration = ofstdReleaseConfiguration();
  const units = ofstdReleaseUnits();
  const artifacts = writeWasmArtifacts(layout, units);
  const specs = expectedWasmArtifactSpecs({ units });
  const receipt = createReceipt({ configuration, units, specs, artifacts });

  assert.deepEqual(validateWasmReleaseReceipt(receipt, {
    version,
    commit,
    expectedUnits: units,
    expectedArtifactPaths: specs.map(({ path }) => path),
    configuration,
    rootDir: repoRoot,
    layout,
  }), []);
  assert.deepEqual(receipt.artifacts.map(({ path }) => path), specs.map(({ path }) => path));
});

test('WASM checker 从候选物理路径读取 exports、glue 与 artifact 文件信息', async () => {
  const { layout } = createFixture('checker-inputs');
  const units = ofstdReleaseUnits();
  writeWasmArtifacts(layout, units);

  const exportEvidence = wasmChecker.collectExportEvidence(units, { layout });
  assert.deepEqual(exportEvidence.failures, []);
  assert.deepEqual(exportEvidence.entries.map(({ unit }) => unit), units);
  assert.deepEqual(exportEvidence.entries[0].cmake, ['_ofsn_alloc', '_ofsn_free']);
  assert.deepEqual(exportEvidence.entries[0].binary, ['ofsn_alloc', 'ofsn_free']);

  const glue = await wasmChecker.loadWasmGlue(units, { layout });
  assert.deepEqual(glue.map(({ unit }) => unit), units);
  assert.ok(glue.every(({ linearMemoryBytes }) => linearMemoryBytes > 0));

  const logicalPath = `dist/wasm/${units[0]}/${units[0]}.wasm`;
  assert.deepEqual(wasmChecker.wasmArtifactFileInfo(logicalPath, { layout }), {
    exists: true,
    sizeBytes: readFileSync(resolveOfslLayoutPath(layout, logicalPath)).byteLength,
    sha256: createHash('sha256').update(readFileSync(resolveOfslLayoutPath(layout, logicalPath))).digest('hex'),
  });
});

test('WASM checker 把候选 outputRoot 与 layout 传给 validated-build reuse 守卫', () => {
  const { layout } = createFixture('reuse-guard');
  const units = ofstdReleaseUnits();
  const expectedPath = resolve(layout.paths.libraries, 'native', units[0]);

  assert.throws(() => wasmChecker.assertWasmBuildReuse({
    units,
    layout,
    outputRoot: layout.paths.outputBaseRoot,
    environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'ofstd' },
  }), (error) => {
    assert.equal(error.message, `pack 复用缺少已验证产物：${expectedPath}`);
    return true;
  });
});

test('audit authority 对 WASM receipt 使用候选 layout 执行 raw hash 与 size readback', () => {
  const { layout } = createFixture('audit-authority');
  const configuration = ofstdReleaseConfiguration();
  const units = ofstdReleaseUnits();
  const artifacts = writeWasmArtifacts(layout, units);
  const specs = expectedWasmArtifactSpecs({ units });
  const receipt = createReceipt({ configuration, units, specs, artifacts });

  assert.deepEqual(auditReport.validateFormalUnderlyingAuthority('wasm', receipt, {
    rootDir: repoRoot,
    version,
    expectedCommit: commit,
    deliveryRoot: null,
    layout,
  }), []);
});

function createFixture(name) {
  const root = mkdtempSync(resolve(fixtureRoot, `${name}-${process.pid}-`));
  fixtureRoots.add(root);
  writeFileSync(resolve(root, 'README.md'), '本夹具由 wasmReleaseOutputLayout.test.mjs 创建并清理。\n', {
    encoding: 'utf8',
    flag: 'wx',
  });
  const outputRoot = resolve(root, 'candidate-output');
  mkdirSync(outputRoot);
  const layout = resolveReleaseOutputLayout({
    sourceRoot: repoRoot,
    outputRoot,
    args: ['--mode', 'release', '--candidate-id', `ofsl-v2-${randomUUID()}`],
    environment: {},
  });
  return { layout, root };
}

function writeWasmArtifacts(layout, units) {
  const artifacts = new Map();
  for (const unit of units) {
    writeLayoutArtifact(layout, `dist/wasm/${unit}/${unit}.wasm`, createWasmFunctionExports(['ofsn_alloc', 'ofsn_free']));
    writeLayoutArtifact(layout, `dist/wasm/${unit}/${unit}.js`, [
      'module.exports = async function () {',
      '  const memory = new WebAssembly.Memory({ initial: 1 });',
      '  return { _ofsn_alloc: () => 0, _ofsn_free: () => {}, HEAPU8: new Uint8Array(memory.buffer) };',
      '};',
      '',
    ].join('\n'));
    writeLayoutArtifact(layout, `dist/wasm/${unit}/exports.cmake`, 'set(OFSL_WASM_EXPORTS "_ofsn_alloc" "_ofsn_free")\n');
  }
  for (const spec of expectedWasmArtifactSpecs({ units })) {
    const path = resolveOfslLayoutPath(layout, spec.path);
    const bytes = readFileSync(path);
    artifacts.set(spec.path, {
      ...spec,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      sizeBytes: bytes.byteLength,
    });
  }
  return artifacts;
}

function writeLayoutArtifact(layout, logicalPath, contents) {
  const path = resolveOfslLayoutPath(layout, logicalPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, { flag: 'wx' });
}

function createReceipt({ configuration, units, specs, artifacts }) {
  const artifactSpecs = specs.map(({ path }) => artifacts.get(path));
  return {
    receiptType: 'wasm-artifacts-receipt',
    status: 'GO',
    laneStatus: 'HOST_WASM_RECEIPT',
    version,
    module: 'ofstd',
    canonicalModule: 'foundation',
    commit,
    worktreeStatus: '',
    finalCommit: commit,
    finalWorktreeStatus: '',
    units,
    activeTargets: configuration.activeTargets,
    frozenTargetsNotStartedByDefault: configuration.frozenTargets,
    wasmCheck: {
      lane: 'wasm',
      activeTargets: configuration.activeTargets,
      frozenTargetsNotStartedByDefault: configuration.frozenTargets,
    },
    parityCheck: {
      lane: 'parity',
      foundationMemoryIsolation: true,
      activeTargets: configuration.activeTargets,
      frozenTargetsNotStartedByDefault: configuration.frozenTargets,
    },
    glue: units.map((unit) => ({ unit, factory: 'default', linearMemoryBytes: 65536 })),
    browser: {
      chromium: { status: 'passed', coverageLevel: 'full-vector', coverage },
      firefox: { status: 'passed', coverageLevel: 'full-vector', coverage },
      'safari-equivalent': { status: 'passed', engine: 'webkit', equivalentFor: 'safari', coverageLevel: 'full-vector', coverage },
    },
    browserCoverageLevel: 'full-vector',
    browserCoverage: coverage,
    browserFullCapabilityStatus: 'passed',
    artifacts: artifactSpecs,
    exports: units.map((unit) => ({ unit, cmake: ['_ofsn_alloc', '_ofsn_free'], binary: ['ofsn_alloc', 'ofsn_free'] })),
  };
}
