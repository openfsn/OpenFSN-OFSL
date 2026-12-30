import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { captureCiInputs, createCiExecutionRecorder } from '../../../scripts/ci/ofsl-ci-evidence.mjs';

import {
  buildOfstdStageInputDigests,
  cachedStageEvidence,
} from './ofstd-stage-cache.mjs';

const STAGES = ['wave1', 'wave2', 'aggregate', 'bindings'];
const STAGE_INPUT_ROOTS = [
  'cmake/ofsl-module.cmake',
  'config/ofstd-stl-allowlist.json',
  'config/ofstd-stl-allowlist-platform.json',
  'cpp/core/atomic',
  'cpp/core/binary',
  'cpp/core/collections',
  'cpp/core/deterministic_random',
  'cpp/core/execution',
  'cpp/core/math',
  'cpp/core/memory_buffer',
  'cpp/core/numeric',
  'cpp/core/ofstd',
  'cpp/core/synchronization',
  'cpp/core/text_codec',
  'cpp/core/time',
  'cpp/runtime',
  'scripts/cmake',
  'scripts/native',
  'tests/collections',
  'tests/execution',
  'tests/memory',
  'tests/ofstd',
  'tests/synchronization',
  'tests/time',
  'generator/templates/cpp_core',
  'generator/templates/cpp_sdk',
  'generator/templates/ts_sdk',
  'packages/ofsl-runtime/src',
  'scripts/generator',
  'scripts/wasm',
  'tests/framework',
  'tests/modules/ofstd',
  'tests/fixtures/ofstd-conformance',
];
const TEST_CANDIDATE = createTestCandidate();

test('OFSTD 原 wave 输入按实际 unit 分开：atomic 接口不失效 Wave1', () => {
  const candidate = JSON.parse(readFileSync('reports/migrations/v2/candidate-manifest.json', 'utf8'));
  const before = buildOfstdStageInputDigests({ candidate, root: process.cwd() });
  const next = structuredClone(candidate);
  next.idlDigestMap.atomic = mutateDigest(next.idlDigestMap.atomic);
  const after = buildOfstdStageInputDigests({ candidate: next, root: process.cwd() });
  assert.equal(after.wave1, before.wave1);
  assert.notEqual(after.wave2, before.wave2);
  assert.notEqual(after.aggregate, before.aggregate);
  assert.notEqual(after.bindings, before.bindings);
});

test('OFSTD stage cache 必须让 SDK template 变化只失效 bindings', () => {
  const candidate = JSON.parse(readFileSync('reports/migrations/v2/candidate-manifest.json', 'utf8'));
  const baseline = buildOfstdStageInputDigests({ candidate, root: process.cwd() });
  const changed = structuredClone(candidate);
  const path = Object.keys(changed.templateDigestMap)[0];
  changed.templateDigestMap[path] = mutateDigest(changed.templateDigestMap[path]);
  const after = buildOfstdStageInputDigests({ candidate: changed, root: process.cwd() });

  assert.equal(after.wave1, baseline.wave1);
  assert.equal(after.wave2, baseline.wave2);
  assert.equal(after.aggregate, baseline.aggregate);
  assert.notEqual(after.bindings, baseline.bindings);
});

test('OFSTD stage cache 缺真实执行 identity/raw 元数据时拒绝复用', () => {
  const evidence = { stage: 'ofstd-wave1', resultDigest: 'a'.repeat(64) };
  const cache = { stages: { wave1: { inputDigest: 'b'.repeat(64), evidence } } };

  assert.equal(cachedStageEvidence(cache, 'wave1', 'b'.repeat(64)), null);
  assert.equal(cachedStageEvidence(cache, 'wave1', 'c'.repeat(64)), null);
  assert.equal(cachedStageEvidence(cache, 'bindings', 'b'.repeat(64)), null);
});

test('OFSTD cache 核原成功 raw/identity，篡改和 skipped 均不能复用', () => {
  const parent = resolve('temp/p42-resume-cases-20261017');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'verified-cache-'));
  const sha = (value) => createHash('sha256').update(value).digest('hex');
  try {
    writeFileSync(resolve(root, 'README.md'), '仅OFSTD cache原件reader的Node模型，不代表产品semantic case验收。\n');
    writeFileSync(resolve(root, 'wave.mjs'), 'console.log("OFSTD checks=1 failures=0");\n');
    const captureIdentity = () => captureCiInputs({ sourceRoot: root, inputPaths: ['wave.mjs'],
      dependencies: { complete: true, units: [] }, toolsComplete: true, outputPaths: [], configPaths: [] });
    const current = { name: 'ofstd-wave1', command: process.execPath, args: ['wave.mjs'], cwd: root,
      identity: captureIdentity() };
    const recorder = createCiExecutionRecorder({ sourceRoot: root, profile: 'cache-model',
      requiredStages: [current.name], evidenceParent: root, captureIdentity, replayOutput: false });
    recorder.onStageStart(current);
    const child = spawnSync(current.command, current.args, { cwd: root, shell: false,
      windowsHide: true, stdio: recorder.stdio });
    recorder.onStageEnd({ ...current, status: child.status, elapsedMs: 1 });
    const completed = recorder.finish({ ok: child.status === 0, elapsedMs: 1 });
    const execution = readFileSync(completed.evidencePath);
    const document = JSON.parse(execution);
    const record = document.stages[0];
    const stdoutPath = resolve(completed.evidenceRoot, record.raw.stdout.path);
    const originalStdout = readFileSync(stdoutPath);
    const evidence = { stage: 'ofstd-wave1', resultDigest: 'd'.repeat(64) };
    const cache = { stages: { wave1: { inputDigest: 'e'.repeat(64), evidence,
      execution: { path: relative(root, completed.evidencePath).replaceAll('\\', '/'), sha256: sha(execution) } } } };
    assert.deepEqual(cachedStageEvidence(cache, 'wave1', 'e'.repeat(64), { current, evidenceRoot: root }), evidence);
    writeFileSync(stdoutPath, 'tampered\n');
    assert.equal(cachedStageEvidence(cache, 'wave1', 'e'.repeat(64), { current, evidenceRoot: root }), null);
    writeFileSync(stdoutPath, originalStdout);
    record.skipped = true;
    record.state = 'skipped';
    const skippedExecution = JSON.stringify(document);
    writeFileSync(completed.evidencePath, skippedExecution);
    cache.stages.wave1.execution.sha256 = sha(skippedExecution);
    assert.equal(cachedStageEvidence(cache, 'wave1', 'e'.repeat(64), { current, evidenceRoot: root }), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('OFSTD parity 向量变化必须使 bindings cache miss', () => {
  withStageInputRoot((root) => {
    const vectorPath = resolve(root, 'tests/modules/ofstd/vectors/numeric.json');
    writeFileSync(vectorPath, readFileSync(resolve(process.cwd(), 'tests/modules/ofstd/vectors/numeric.json')));
    const baseline = buildOfstdStageInputDigests({ candidate: TEST_CANDIDATE, root });
    const cache = createEvidenceCache(baseline);

    const changedVector = JSON.parse(readFileSync(vectorPath, 'utf8'));
    changedVector[0].id = `${changedVector[0].id}-cache-change`;
    writeFileSync(vectorPath, JSON.stringify(changedVector), 'utf8');
    const changed = buildOfstdStageInputDigests({ candidate: TEST_CANDIDATE, root });

    assertUnchangedStages(changed, baseline, ['wave1', 'wave2', 'aggregate']);
    assertCacheMiss(cache, 'bindings', changed.bindings);
  });
});

test('OFSTD parity matrix manifest 变化必须使 bindings cache miss', () => {
  withStageInputRoot((root) => {
    const manifestPath = resolve(root, 'tests/modules/ofstd/numeric.matrix.manifest.json');
    writeFileSync(manifestPath, readFileSync(resolve(process.cwd(), 'tests/modules/ofstd/numeric.matrix.manifest.json')));
    const baseline = buildOfstdStageInputDigests({ candidate: TEST_CANDIDATE, root });
    const cache = createEvidenceCache(baseline);

    const changedManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    changedManifest.sdkSurface = `${changedManifest.sdkSurface}-cache-change`;
    writeFileSync(manifestPath, JSON.stringify(changedManifest), 'utf8');
    const changed = buildOfstdStageInputDigests({ candidate: TEST_CANDIDATE, root });

    assertUnchangedStages(changed, baseline, ['wave1', 'wave2', 'aggregate']);
    assertCacheMiss(cache, 'bindings', changed.bindings);
  });
});

test('OFSTD conformance fixture 变化必须使 bindings cache miss', () => {
  withStageInputRoot((root) => {
    const fixturePath = resolve(root, 'tests/fixtures/ofstd-conformance/negative.json');
    writeFileSync(fixturePath, readFileSync(resolve(process.cwd(), 'tests/fixtures/ofstd-conformance/negative.json')));
    const baseline = buildOfstdStageInputDigests({ candidate: TEST_CANDIDATE, root });
    const cache = createEvidenceCache(baseline);

    const changedFixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    changedFixture.profile = `${changedFixture.profile}-cache-change`;
    writeFileSync(fixturePath, JSON.stringify(changedFixture), 'utf8');
    const changed = buildOfstdStageInputDigests({ candidate: TEST_CANDIDATE, root });

    assertUnchangedStages(changed, baseline, ['wave1', 'wave2', 'aggregate']);
    assertCacheMiss(cache, 'bindings', changed.bindings);
  });
});

function withStageInputRoot(run) {
  const parent = resolve('temp/p42-i3-case-identity-20261017');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'ofstd-stage-cache-test-'));
  try {
    for (const path of STAGE_INPUT_ROOTS) mkdirSync(resolve(root, path), { recursive: true });
    mkdirSync(resolve(root, 'tests/modules/ofstd/vectors'), { recursive: true });
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function createTestCandidate() {
  const units = Array.from({ length: 11 }, (_, index) => `unit-${index + 1}`);
  const unitDigests = Object.fromEntries(units.map((unit) => [unit, 'a'.repeat(64)]));
  return {
    requiredProfiles: [{ profile: 'ofstd', contractUnits: units }],
    receiptCoverageDigestMap: { caseAllocation: 'b'.repeat(64) },
    sourceDigestMap: unitDigests,
    idlDigestMap: unitDigests,
    cabiDigestMap: unitDigests,
    sdkDigestMap: unitDigests,
    wasmDigestMap: unitDigests,
    generationRunId: 'stage-cache-test',
    generatorDigestMap: { generator: 'c'.repeat(64) },
    templateDigestMap: { template: 'd'.repeat(64) },
  };
}

function createEvidenceCache(inputDigests) {
  return {
    stages: Object.fromEntries(STAGES.map((stage) => [stage, {
      inputDigest: inputDigests[stage],
      evidence: { stage },
    }])),
  };
}

function assertUnchangedStages(actual, baseline, stages) {
  for (const stage of stages) assert.equal(actual[stage], baseline[stage], `${stage} digest 应保持不变`);
}

function assertCacheMiss(cache, stage, inputDigest) {
  assert.notEqual(cache.stages[stage].inputDigest, inputDigest, `${stage} input digest 应变化`);
  assert.equal(cachedStageEvidence(cache, stage, inputDigest), null, `${stage} 应拒绝复用旧 evidence`);
}

function mutateDigest(digest) {
  return `${digest[0] === '0' ? '1' : '0'}${digest.slice(1)}`;
}
