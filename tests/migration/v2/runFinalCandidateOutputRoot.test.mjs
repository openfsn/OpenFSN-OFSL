import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import { readCanonicalContractTestEvidence } from './contractReceiptEvidence.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';
import { transitionCandidateToContractGreen } from './contractReceiptModel.mjs';
import { createCutoverAppliedManifest, createCutoverReadyReceipt, validateCutoverReadyReceipt } from './finalCandidateModel.mjs';
import { ciExecutionReference, createCiExecutionRecorder } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { CASE_ALLOCATION_GRAPH, caseIdsForDevelopmentStage } from './caseAllocationModel.mjs';
import { migrationCaseBinding } from './migrationCaseEvidence.mjs';
import { LOCAL_PERFORMANCE_AUTH_PATH } from './localPerformanceAcceptance.mjs';
import { createModulesReceipt, MODULES_PROFILE_EXPECTATIONS,
  transitionCandidateToModulesGreen } from './modulesReceiptModel.mjs';
import { modulesAggregateModelFixture } from './currentReceiptModelFixture.mjs';
import { createOfstdReceipt, transitionCandidateToOfstdGreen } from './ofstdReceiptModel.mjs';
import { buildCandidateStagePlan } from '../../../scripts/build/build-all.mjs';
import { loadModulesRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { resolveProfiles } from '../../../scripts/build/build-active-profiles.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { FINAL_CANDIDATE_RAW_RECEIPT_PATH, readFinalCandidateRawReceipt } from '../../../scripts/release/lib/candidate-release-gates.mjs';
import {
  parseFinalCandidateArgs,
  readEmscriptenVersion,
  readPackageDigestMap,
} from './runFinalCandidate.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const runnerPath = resolve(repoRoot, 'tests/migration/v2/runFinalCandidate.mjs');

test('finalize 真实落盘绑定最终双文件，同版本A/B隔离并在碰撞前保留原字节', () => {
  withRawOutput((a) => withRawOutput((b) => {
    const first = prepareFinalRawOutput(a, 'raw-candidate-a');
    const second = prepareFinalRawOutput(b, 'raw-candidate-b');
    const run = ({ context, env }) => spawnSync(process.execPath, [runnerPath, '--finalize-green', '--output-root', context.outputRoot], {
      cwd: repoRoot, encoding: 'utf8', shell: false, env,
    });
    const resultA = run(first);
    assert.equal(resultA.status, 0, resultA.stderr);
    const aFiles = finalRawFiles(a).map((path) => readFileSync(path));
    const resultB = run(second);
    assert.equal(resultB.status, 0, resultB.stderr);
    assert.deepEqual(finalRawFiles(a).map((path) => readFileSync(path)), aFiles);
    assert.equal(readFinalCandidateRawReceipt(first.context).status, 'GO');
    assert.equal(readFinalCandidateRawReceipt(second.context).status, 'GO');
    assert.equal(readFinalCandidateRawReceipt({ ...second.context, layout: first.context.layout }).status, 'NO-GO');
    const collision = run(first);
    assert.notEqual(collision.status, 0);
    assert.match(collision.stderr, /已存在，禁止覆盖/u);
    assert.deepEqual(finalRawFiles(a).map((path) => readFileSync(path)), aFiles);
    const sidecarPath = resolve(b, FINAL_CANDIDATE_RAW_RECEIPT_PATH);
    unlinkSync(sidecarPath);
    assert.equal(readFinalCandidateRawReceipt(second.context).status, 'NO-GO');
  }));
});

test('finalize 的sidecar碰撞在最终manifest和receipt写入前拒绝', () => {
  withRawOutput((root) => {
    const { env } = prepareFinalRawOutput(root, 'raw-collision');
    const manifestPath = finalRawFiles(root)[0];
    const original = readFileSync(manifestPath);
    writeFileSync(resolve(root, FINAL_CANDIDATE_RAW_RECEIPT_PATH), '已存在的合成证据\n');
    const result = spawnSync(process.execPath, [runnerPath, '--finalize-green', '--output-root', root], {
      cwd: repoRoot, encoding: 'utf8', shell: false, env,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /已存在，禁止覆盖/u);
    assert.deepEqual(readFileSync(manifestPath), original);
    assert.equal(existsSync(finalRawFiles(root)[1]), false);
  });
});

test('finalize 拒绝既存final receipt或pending文件而不覆盖predecessor', () => {
  withRawOutput((root) => {
    const { env } = prepareFinalRawOutput(root, 'raw-receipt-collision');
    const manifestPath = finalRawFiles(root)[0];
    const before = readFileSync(manifestPath);
    for (const collisionPath of [finalRawFiles(root)[1], `${manifestPath}.pending`]) {
      writeFileSync(collisionPath, '不得覆盖的合成文件\n');
      const preserved = readFileSync(collisionPath);
      const result = spawnSync(process.execPath, [runnerPath, '--finalize-green', '--output-root', root], {
        cwd: repoRoot, encoding: 'utf8', shell: false, env, timeout: 60000,
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /已存在，禁止覆盖/u);
      assert.deepEqual(readFileSync(manifestPath), before);
      assert.deepEqual(readFileSync(collisionPath), preserved);
      unlinkSync(collisionPath);
    }
  });
});

function finalRawFiles(root) {
  return ['reports/migrations/v2/candidate-manifest.json', 'reports/migrations/v2/final-receipt.json', FINAL_CANDIDATE_RAW_RECEIPT_PATH]
    .map((path) => resolve(root, path));
}

function prepareFinalRawOutput(outputRoot, candidateId) {
  const registry = loadModulesRegistry();
  const requiredProfiles = resolveProfiles(registry.activeProfiles, registry)
    .map(({ name, moduleNames }) => ({ profile: name, contractUnits: moduleNames }));
  const digest = 'a'.repeat(64);
  const sourceCommit = 'b'.repeat(40);
  const coverage = { caseAllocation: digest, contract: digest, cutover: digest, modules: digest, ofstd: digest, final: null };
  const receipts = Object.fromEntries(['contractReceipt', 'cutoverReceipt', 'moduleReceipt', 'ofstdReceipt', 'cutoverReadyReceipt']
    .map((name) => [name, { path: `reports/migrations/v2/${name}.json`, receiptDigest: digest }]));
  const body = {
    version: '2.0.0', releaseVersion: '2.0.0', againstVersion: '0.8.0', status: 'cutover-applied', manifestRevision: 5,
    previousManifestDigest: digest, candidateId, migrationRunId: digest, sourceCommit, sourceTreeDigest: digest, cutoverDigest: digest,
    generationRunId: 'raw-binding-unit-fixture', sourceDigestMap: { foundation: digest }, idlDigestMap: { foundation: digest },
    aggregateSourceDigest: sha256OfCanonicalJson({ foundation: digest }), aggregateIdlDigest: sha256OfCanonicalJson({ foundation: digest }),
    dirtyState: { boundToCommit: true, sourceCommit }, requiredProfiles, receiptCoverageDigestMap: coverage,
    receipts: { ...receipts, finalReceipt: null },
    candidateInputs: { candidateId, postCutoverSourceTreeDigest: digest, cutoverDigest: digest, version: '2.0.0', againstVersion: '0.8.0',
      toolchain: {}, requiredProfiles, receiptCoverageDigestMap: coverage },
  };
  const manifest = { ...body, manifestDigest: sha256OfCanonicalJson(body) };
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId });
  const env = createOfslOutputLayoutEnvironment(layout);
  const plan = buildCandidateStagePlan({ version: '2.0.0', candidateManifest: manifest, outputRoot });
  const report = { version: '2.0.0', status: 'passed', error: null, durationMs: 1,
    stages: plan.stages.map(({ name }) => ({ name, status: 'passed' })) };
  for (const [path, value] of [['reports/migrations/v2/candidate-manifest.json', manifest], ['reports/build/build-all-2.0.0.json', report]]) {
    mkdirSync(dirname(resolve(outputRoot, path)), { recursive: true });
    writeFileSync(resolve(outputRoot, path), `${JSON.stringify(value, null, 2)}\n`);
  }
  mkdirSync(layout.paths.packages, { recursive: true });
  writeFileSync(resolve(layout.paths.packages, 'unit-fixture.txt'), '合成单测产物，不是候选制品\n');
  return { env, context: { rootDir: repoRoot, outputRoot, layout, expectedCommit: sourceCommit, version: '2.0.0' } };
}

function withRawOutput(run) {
  const parent = resolve(repoRoot, 'temp/plan0042-b4-final-raw-impl-20261015');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'output-fixture-'));
  try { run(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

test('final candidate 参数保留默认根并绑定仓库内隔离输出根', () => {
  const defaults = parseFinalCandidateArgs(['--precutover']);
  assert.equal(defaults.sourceRoot, repoRoot);
  assert.equal(defaults.outputRoot, repoRoot);

  withTempRoot((outputRoot) => {
    const isolated = parseFinalCandidateArgs(['--output-root', outputRoot, '--precutover']);
    assert.equal(isolated.sourceRoot, repoRoot);
    assert.equal(isolated.outputRoot, outputRoot);
  });
});

test('final candidate CLI 在写盘前拒绝仓库外输出根', () => {
  const outputRoot = join(tmpdir(), `ofsl-final-candidate-outside-${process.pid}`);
  assert.equal(existsSync(outputRoot), false);
  const manifestPath = resolve(repoRoot, 'reports/migrations/v2/candidate-manifest.json');
  const manifestBefore = readFileSync(manifestPath);

  const result = spawnSync(process.execPath, [runnerPath, '--precutover', '--output-root', outputRoot], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /只能是仓库根或仓库 temp/);
  assert.equal(existsSync(outputRoot), false, '拒绝非法根时不得创建输出目录');
  assert.deepEqual(readFileSync(manifestPath), manifestBefore, '拒绝非法根时不得触碰原 candidate');
});

test('产品包跟随生态配置版本，codegen-kit 绑定自身实际 component 版本', (t) => {
  const version = readRepositoryVersion({ rootDir: repoRoot });
  const runtime = JSON.parse(readFileSync(resolve(repoRoot, 'packages/ofsl-runtime/package.json'), 'utf8'));
  const consumer = JSON.parse(readFileSync(resolve(repoRoot, 'packages/ofsl-consumer-kit/package.json'), 'utf8'));
  const codegen = JSON.parse(readFileSync(resolve(repoRoot, 'packages/codegen-kit/package.json'), 'utf8'));
  const digests = readPackageDigestMap();

  assert.equal(runtime.version, version);
  assert.equal(consumer.version, version);
  assert.equal(digests['packages/codegen-kit/package.json'], sha256OfCanonicalJson(codegen));
  t.diagnostic(`openfsn.package.json version=${version}；codegen-kit component=${codegen.version}；摘要绑定=${digests['packages/codegen-kit/package.json']}`);
});

test('Emscripten 版本来自已解析工具的 --version 输出', (t) => {
  const version = readEmscriptenVersion();
  assert.match(version, /^\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?$/u);
  t.diagnostic(`Emscripten 实测版本：${version}`);
});

test('CUTOVER_READY 到 APPLIED 保留显式Source owner和隔离Output，不回落到cwd', () => {
  withTempRoot((outputRoot) => {
    const inputs = createCurrentPrecutoverInputs({ outputRoot, sourceRoot: repoRoot });
    const ready = createCutoverReadyReceipt(inputs);
    assert.equal(validateCutoverReadyReceipt(ready, inputs), ready);
    const appliedInputs = { ...inputs, cutoverReadyReceipt: ready,
      postCutoverSourceTreeDigest: 'a'.repeat(64), cutoverDigest: 'b'.repeat(64), sourceCommit: 'c'.repeat(40),
      toolchain: { node: process.version }, candidateId: 'ofsl-v2-dddddddddddddddd',
      oldSurfaceNegative: Array.from({ length: inputs.candidate.generatorArtifacts.expectedCount }, (_, index) => ({
        path: String(index).padStart(5, '0'), absent: true, sha256: 'e'.repeat(64), legacyTokens: ['legacy'] })) };
    assertReceiptCreateProducerBoundary(inputs, outputRoot);
    const invalidTest = structuredClone(inputs);
    const missingPath = relative(repoRoot, resolve(outputRoot, 'missing-managed-test.mjs')).replaceAll('\\', '/');
    assert.equal(existsSync(resolve(repoRoot, missingPath)), false);
    invalidTest.contractReceipt.testEvidence.records[0].tests[0].path = missingPath;
    const { recordDigest: _recordDigest, ...invalidTestBody } = invalidTest.contractReceipt.testEvidence;
    invalidTest.contractReceipt.testEvidence.recordDigest = sha256OfCanonicalJson(invalidTestBody);
    const { receiptDigest: _invalidDigest, ...invalidReceiptBody } = invalidTest.contractReceipt;
    invalidTest.contractReceipt = withReceiptDigest(invalidReceiptBody);
    assert.throws(() => createCutoverReadyReceipt(invalidTest), /contract test evidence .*tests 漂移/u,
      '缺失的非受管测试引用必须先被exact-set拒绝');
    assert.throws(() => validateCutoverReadyReceipt(ready, invalidTest), /contract test evidence .*tests 漂移/u);
    const previousCwd = process.cwd();
    process.chdir(outputRoot);
    try {
      assert.equal(createCutoverAppliedManifest(appliedInputs).status, 'cutover-applied');
      assert.throws(() => createCutoverAppliedManifest({ ...appliedInputs, root: outputRoot, sourceRoot: outputRoot }),
        /Source expected 必须绑定唯一 SourceRoot/u, '错误Source不得被当作正式owner');
      const { root: _root, sourceRoot: _sourceRoot, ...lostContext } = appliedInputs;
      assert.throws(() => createCutoverAppliedManifest(lostContext), /Source expected 必须绑定唯一 SourceRoot/u,
        '丢失上下文必须复现原失败，不能暗中使用主仓owner');
    } finally { process.chdir(previousCwd); }
  });
});

function assertReceiptCreateProducerBoundary(inputs, outputRoot) {
  const previousAuth = process.env[LOCAL_PERFORMANCE_AUTH_PATH];
  // 只触发生成端producer校验；此路径不存在，绝不构造有效Root授权。
  process.env[LOCAL_PERFORMANCE_AUTH_PATH] = resolve(outputRoot, 'missing-root-auth.json');
  try {
    const otherRoot = resolve(outputRoot, 'B');
    const evidence = ofstdEvidence(inputs.ofstdReceipt);
    evidence.performance.baselineAccepted = true;
    evidence.caseExecutionEvidence = recordProducerModel('ofstd', inputs.ofstdReceipt.previousManifestSnapshot, outputRoot);
    assert.throws(() => createOfstdReceipt({ candidate: inputs.ofstdReceipt.previousManifestSnapshot,
      contractReceipt: inputs.contractReceipt, evidence, root: otherRoot, sourceRoot: repoRoot }), /生成端必须使用原执行producer/u,
    'OFSTD公开create不得用B冒充A的原执行');
    const modules = inputs.modulesReceipt;
    const moduleEvidence = { schemaVersion: modules.semanticCoreEvidence.schemaVersion,
      migrationRunId: modules.migrationRunId, profiles: modules.coverage.profiles, aggregate: modules.coverage.aggregate,
      sourceCoverage: modules.coverage.sourceCoverage, profileClosure: modules.profileClosure,
      deletionAllowlistDigest: modules.deletionAllowlist.allowlistDigest,
      deletionAllowlistEntryCount: modules.deletionAllowlist.entryCount,
      performance: { ...modules.performanceEvidence, baselineAccepted: true },
      caseExecutionEvidence: recordProducerModel('modules', modules.previousManifestSnapshot, outputRoot) };
    assert.throws(() => createModulesReceipt({ candidate: modules.previousManifestSnapshot, ofstdReceipt: inputs.ofstdReceipt,
      contractReceipt: inputs.contractReceipt, evidence: moduleEvidence, deletionAllowlist: inputs.deletionAllowlist,
      root: otherRoot, sourceRoot: repoRoot }), /生成端必须使用原执行producer/u,
    'Modules公开create不得用B冒充A的原执行');
  } finally {
    if (previousAuth === undefined) delete process.env[LOCAL_PERFORMANCE_AUTH_PATH];
    else process.env[LOCAL_PERFORMANCE_AUTH_PATH] = previousAuth;
  }
}

function recordProducerModel(scope, candidate, outputRoot) {
  const evidence = {};
  const owners = [...new Set(Object.values(CASE_ALLOCATION_GRAPH).filter((row) => row.receiptScope === scope)
    .map((row) => row.developmentOwnerStage))].sort();
  for (const owner of owners) {
    const stage = { name: owner, command: process.execPath, args: ['fixture-only'], cwd: repoRoot };
    const identity = Object.fromEntries(['inputs', 'dependencies', 'tools', 'config', 'environment', 'outputs']
      .map((field) => [field, { complete: false, files: {} }]));
    const recorder = createCiExecutionRecorder({ sourceRoot: repoRoot, profile: 'producer-model-only',
      requiredStages: [owner], evidenceParent: outputRoot, replayOutput: false,
      captureIdentity: () => identity, captureCases: () => caseIdsForDevelopmentStage(owner).map((id) => ({ id, state: 'passed' })),
      executionBinding: migrationCaseBinding({ candidate, sourceRoot: repoRoot, outputRoot }) });
    recorder.onStageStart(stage);
    writeFileSync(recorder.stdio[1], '仅producer回执模型夹具，非产品执行。\n');
    recorder.onStageEnd({ ...stage, status: 0, elapsedMs: 0 });
    const completed = recorder.finish({ ok: true, elapsedMs: 0 });
    evidence[owner] = { reference: ciExecutionReference({ sourceRoot: repoRoot, evidencePath: completed.evidencePath }) };
  }
  return evidence;
}

function createCurrentPrecutoverInputs({ outputRoot, sourceRoot }) {
  const contractReceipt = readRepoJson('reports/migrations/v2/contract-receipt.json');
  const ofstdReceipt = readRepoJson('reports/migrations/v2/ofstd-receipt.json');
  const modulesReceipt = readRepoJson('reports/migrations/v2/modules-receipt.json');
  const deletionAllowlist = readRepoJson('reports/migrations/v2/modules-deletion-allowlist.json');
  const testEvidence = readCanonicalContractTestEvidence({ root: sourceRoot });
  const { receiptDigest: _oldDigest, ...contractBody } = contractReceipt;
  // 仅更新内存模型到当前Source投影；不产生Generator/语义执行或改写冻结receipt。
  const expectation = buildSourceTargetExpectation({ sourceRoot });
  const { manifestDigest: _pendingDigest, ...pendingBody } = contractReceipt.previousManifestSnapshot;
  const pendingCandidate = withManifestDigest({ ...pendingBody,
    targetDecisions: { ...pendingBody.targetDecisions, rowCount: expectation.rowCount,
      aggregateDigest: sha256OfCanonicalJson(expectation.rows) },
    currentInventory: { ...pendingBody.currentInventory, rowCount: expectation.rowCount } });
  const coverage = { ...contractBody.coverage, targetRowCount: expectation.rowCount };
  const currentContractReceipt = withReceiptDigest({ ...contractBody, testEvidence, coverage,
    coverageDigest: sha256OfCanonicalJson(coverage), previousManifestDigest: pendingCandidate.manifestDigest,
    previousManifestSnapshot: pendingCandidate,
    candidateManifest: { ...contractBody.candidateManifest, manifestDigest: pendingCandidate.manifestDigest } });
  const contractCandidate = transitionCandidateToContractGreen({
    candidate: pendingCandidate,
    receipt: currentContractReceipt,
    sourceRoot,
  });
  const currentOfstdReceipt = createOfstdReceipt({
    candidate: contractCandidate,
    contractReceipt: currentContractReceipt,
    evidence: ofstdEvidence(ofstdReceipt),
    root: outputRoot,
    sourceRoot,
  });
  const ofstdCandidate = transitionCandidateToOfstdGreen({
    candidate: contractCandidate,
    receipt: currentOfstdReceipt,
    allowHistoricalPerformance: true,
  });
  const { receiptDigest: _oldModulesDigest, ...modulesBody } = modulesReceipt;
  // 本测试只构造当前门禁的内存夹具，不改写或重新认证历史冻结回执。
  const aggregateFixture = modulesAggregateModelFixture();
  const currentCoverage = {
    ...modulesReceipt.coverage,
    activeMethodCount: Object.values(MODULES_PROFILE_EXPECTATIONS).reduce((sum, entry) => sum + entry.activeMethodCount, 0),
    aggregate: { ...aggregateFixture, resultDigest: sha256OfCanonicalJson(aggregateFixture) },
    profiles: modulesReceipt.coverage.profiles.map((profile) => {
      const body = { ...profile, ...MODULES_PROFILE_EXPECTATIONS[profile.profile] };
      return { ...body, resultDigest: sha256OfCanonicalJson({ fixture: 'isolated-source-root', ...body }) };
    }),
  };
  const currentModulesReceipt = withReceiptDigest({
    ...modulesBody,
    coverage: currentCoverage,
    coverageDigest: sha256OfCanonicalJson(currentCoverage),
    semanticCoreEvidence: {
      ...modulesReceipt.semanticCoreEvidence,
      aggregateResultDigest: currentCoverage.aggregate.resultDigest,
      profileResultDigestMap: Object.fromEntries(currentCoverage.profiles.map((profile) => [profile.profile, profile.resultDigest])),
    },
    previousManifestDigest: ofstdCandidate.manifestDigest,
    previousManifestSnapshot: ofstdCandidate,
    candidateManifest: {
      ...modulesReceipt.candidateManifest,
      manifestDigest: ofstdCandidate.manifestDigest,
    },
    ofstdReceipt: {
      ...modulesReceipt.ofstdReceipt,
      receiptDigest: currentOfstdReceipt.receiptDigest,
      coverageDigest: currentOfstdReceipt.coverageDigest,
    },
  });
  const candidate = transitionCandidateToModulesGreen({
    candidate: ofstdCandidate,
    receipt: currentModulesReceipt,
    allowHistoricalPerformance: true,
  });
  return {
    candidate,
    contractReceipt: currentContractReceipt,
    ofstdReceipt: currentOfstdReceipt,
    modulesReceipt: currentModulesReceipt,
    deletionAllowlist,
    profileClosure: currentModulesReceipt.profileClosure,
    targetDecisions: candidate.targetDecisions,
    root: outputRoot,
    sourceRoot,
    allowHistoricalEvidence: false,
    allowHistoricalPerformance: true,
  };
}

function ofstdEvidence(receipt) {
  return {
    schemaVersion: receipt.semanticCoreEvidence.schemaVersion,
    migrationRunId: receipt.migrationRunId,
    sourceCoverage: receipt.coverage.sourceCoverage,
    wave1: receipt.subReceipts.wave1,
    wave2: receipt.subReceipts.wave2,
    aggregate: receipt.aggregateEvidence,
    bindings: receipt.bindingEvidence,
    // 合成模型只验证上下文传播，不能充作真实stage或性能证据。
    performance: { totalDurationMs: 1,
      stageDurationsMs: { aggregate: 0, bindings: 0, wave1: 0, wave2: 1 },
      stageModes: { aggregate: 'executed', bindings: 'executed', wave1: 'executed', wave2: 'executed' } },
  };
}

function readRepoJson(path) {
  return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
}

function withManifestDigest(manifest) {
  return { ...manifest, manifestDigest: sha256OfCanonicalJson(manifest) };
}

function withReceiptDigest(receipt) {
  return { ...receipt, receiptDigest: sha256OfCanonicalJson(receipt) };
}

function withTempRoot(run) {
  const parent = resolve(repoRoot, 'temp/p50-s41-receipt-context-fix-20261027');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'final-candidate-output-root-'));
  try {
    assertWithinTemp(root);
    assert.equal(lstatSync(root).isSymbolicLink(), false);
    writeFileSync(resolve(root, 'README.md'), '中文说明：本目录由 focused 测试创建并在 finally 清理。\n', 'utf8');
    run(root);
  } finally {
    assertWithinTemp(root);
    assert.equal(lstatSync(root).isSymbolicLink(), false);
    rmSync(root, { recursive: true, force: true });
  }
}

function assertWithinTemp(path) {
  const relation = relative(resolve(repoRoot, 'temp'), resolve(path));
  assert.ok(relation && relation !== '..' && !relation.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)
    && !isAbsolute(relation), `focused 清理路径必须位于仓库 temp/**：${path}`);
}
