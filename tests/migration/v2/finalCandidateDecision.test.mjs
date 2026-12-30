import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test, { after } from 'node:test';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { createFinalGreen, validateFinalGreen } from './finalCandidateDecision.mjs';
import * as candidateGates from '../../../scripts/release/lib/candidate-release-gates.mjs';
import { writeFormalGateReceipt } from '../../../scripts/release/lib/formal-gate-receipt.mjs';
import { captureCurrentOfslCiExecution } from '../../../scripts/ci/ofsl-ci.mjs';
import { captureCiFileIdentities, ciExecutionReference, createCiExecutionRecorder, readCiExecutionCoverage } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { createCiIdentityCapture } from '../../../scripts/ci/ofsl-ci-identity.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';
import { CASE_ALLOCATION_GRAPH, caseIdsForDevelopmentStage, caseIdsForFinalRerunScope } from './caseAllocationModel.mjs';
import { createPostCutoverCaseResult, readMigrationCaseCoverage, migrationBehaviorContext, migrationCaseBinding,
  migrationCaseTargetDigests, recordMigrationOwnerOperation } from './migrationCaseEvidence.mjs';
import { normalizeBindingEvidence, normalizeWaveEvidence } from '../../ofstd/v2/ofstd-green-evidence.mjs';
import { MODULES_AGGREGATE_GROUPS, MODULES_PROFILE_EXPECTATIONS } from './modulesReceiptModel.mjs';
import { modulesAggregateModelFixture } from './currentReceiptModelFixture.mjs';

const ciRoot = resolve(import.meta.dirname, '../../..');
const ciParent = resolve(ciRoot, 'temp/p42-resume-cases-20261017');
mkdirSync(ciParent, { recursive: true });
const ciFixtureRoot = mkdtempSync(resolve(ciParent, 'final-decision-'));
const caseRoot = resolve(ciFixtureRoot, 'migration-model');
writeFileSync(resolve(ciFixtureRoot, 'README.md'), 'FINAL strict reader 独占真实原runner夹具，测试完成清理。\n');
after(() => rmSync(ciFixtureRoot, { recursive: true }));
let ciFixtureCoverage;
let reusedCiFixtureCoverage;
let originalCiEvidencePath;
let finalModel;
function executedCiFixture(reuse = false) {
  if (reuse && reusedCiFixtureCoverage) return reusedCiFixtureCoverage;
  if (!ciFixtureCoverage || reuse) {
    const layout = resolveRunnerLayout({ sourceRoot: ciRoot,
      args: ['--output-root', caseRoot, '--mode', 'release', '--candidate-id', 'ofsl-v2-fixture'] });
    const current = captureCurrentOfslCiExecution({ sourceRoot: ciRoot, layout });
    // 只造reader模型原件；用原stage定义与当前生产factory，不伪称实际运行full CI。
    const recorder = createCiExecutionRecorder({ sourceRoot: ciRoot, profile: 'full',
      requiredStages: current.requiredStages, evidenceParent: ciFixtureRoot, replayOutput: false,
      captureIdentity: (stage) => current.currentStages.find((value) => value.name === stage.name).identity,
      captureCases: (stage) => stage.name.startsWith('test:migration-')
        ? caseIdsForFinalRerunScope(stage.name.includes('-ofstd-') ? 'ofstd' : 'modules').map((id) => ({ id, state: 'passed' })) : [],
      ...(reuse ? { reuseEvidencePath: originalCiEvidencePath } : {}),
      executionBinding: { sourceRoot: ciRoot, outputRoot: caseRoot, candidateId: 'ofsl-v2-fixture', mode: 'release' } });
    for (const stage of current.currentStages) {
      const reused = recorder.verifyStageReuse(stage);
      if (reused) { recorder.onStageEnd({ name: stage.name, ...reused }); continue; }
      recorder.onStageStart(stage);
      writeFileSync(recorder.stdio[1], stage.name.startsWith('test:migration-')
        ? JSON.stringify(migrationModel.postResults[stage.name.includes('-ofstd-') ? 'ofstd' : 'modules'])
        : '仅full stage reader模型原件，不是full CI运行证据\n');
      recorder.onStageEnd({ ...stage, status: 0, elapsedMs: 0 });
    }
    const result = recorder.finish({ ok: true, elapsedMs: 0 });
    const reference = ciExecutionReference({ sourceRoot: ciRoot, evidencePath: result.evidencePath });
    const coverage = readCiExecutionCoverage({ sourceRoot: ciRoot, reference, requiredStages: current.requiredStages,
      requiredCases: current.requiredCases,
      currentStages: current.currentStages, expectedBinding: { sourceRoot: ciRoot, outputRoot: caseRoot,
        candidateId: 'ofsl-v2-fixture', mode: 'release' } });
    if (reuse) reusedCiFixtureCoverage = coverage;
    else { ciFixtureCoverage = coverage; originalCiEvidencePath = result.evidencePath; }
  }
  return reuse ? reusedCiFixtureCoverage : ciFixtureCoverage;
}

test('FINAL_GREEN 必须绑定单次stage DAG、clean candidate与artifact digest', () => {
  const manifest = candidateFixture();
  const expectedStageNames = ['candidate:preflight', 'emit:compiler', 'emit:generator', 'ci', 'aiaudit'];
  const buildReport = reportFixture(expectedStageNames);
  const artifactDigestMap = { 'dist/_artifacts/openfsn-ofsl-2.0.0.tgz': 'a'.repeat(64) };
  let result;
  try {
    result = createFinalGreen({ manifest, buildReport, expectedStageNames, artifactDigestMap, outputRoot: caseRoot });
  } catch (error) {
    throw new Error(`${error.message}\n模型当前输入差集：${JSON.stringify(modelInputDifferences())}`, { cause: error });
  }
  finalModel = structuredClone(result);
  assert.equal(result.manifest.status, 'final-green');
  assert.equal(result.manifest.manifestRevision, 6);
  assert.equal(result.receipt.receiptName, 'FINAL_GREEN');
  assert.equal(validateFinalGreen({
    manifest: result.manifest,
    predecessor: manifest,
    receipt: result.receipt,
    buildReport,
    expectedStageNames,
    artifactDigestMap,
    outputRoot: caseRoot,
  }).manifestDigest, result.manifest.manifestDigest);
});

function modelInputDifferences() {
  const references = Object.values(migrationModel.postResults).flatMap((value) => Object.values(value.caseExecutionEvidence));
  return references.flatMap((evidence) => {
    const path = resolve(ciRoot, evidence.reference.path);
    const execution = JSON.parse(readFileSync(path));
    const record = execution.stages[0];
    const raw = JSON.parse(readFileSync(resolve(dirname(path), record.raw.stdout.path)));
    const layout = resolveRunnerLayout({ sourceRoot: ciRoot, args: ['--output-root', caseRoot,
      '--mode', 'release', '--candidate-id', 'ofsl-v2-fixture'] });
    const environment = migrationBehaviorContext({ sourceRoot: ciRoot, environment: createOfslOutputLayoutEnvironment(layout) }).environment;
    const current = createCiIdentityCapture({ sourceRoot: ciRoot, profile: execution.profile,
      stages: [record], environment, layout }).captureIdentity(record).inputs;
    Object.assign(current.files, captureCiFileIdentities({ root: ciRoot, paths: raw.knownInputPaths ?? [] }));
    const before = record.identity.inputs;
    const differences = [...new Set([...Object.keys(before.files), ...Object.keys(current.files)])]
      .filter((file) => before.files[file] !== current.files[file]);
    return sha256OfCanonicalJson(before) === sha256OfCanonicalJson(current) ? []
      : [{ owner: record.name, files: differences, beforeComplete: before.complete, currentComplete: current.complete,
        beforeReasons: before.incompleteReasons, currentReasons: current.incompleteReasons }];
  });
}

test('FINAL_GREEN 对重复full CI、失败AIAudit与artifact漂移fail-closed', () => {
  const manifest = candidateFixture();
  const stages = ['candidate:preflight', 'emit:compiler', 'emit:generator', 'ci', 'aiaudit'];
  const artifacts = { 'dist/sdk/a.js': 'b'.repeat(64) };
  assert.throws(() => createFinalGreen({
    manifest,
    buildReport: reportFixture([...stages, 'ci']),
    expectedStageNames: [...stages, 'ci'],
    artifactDigestMap: artifacts,
  }), /一次 full CI/);
  const failedAudit = reportFixture(stages);
  failedAudit.stages.at(-1).status = 'failed';
  assert.throws(() => createFinalGreen({ manifest, buildReport: failedAudit, expectedStageNames: stages, artifactDigestMap: artifacts }),
    /未通过 stage/);
});

test('FINAL_GREEN 必须拒绝缺失 AIAudit stage 的 candidate DAG', () => {
  const stages = ['candidate:preflight', 'emit:compiler', 'emit:generator', 'ci'];
  assert.throws(() => createFinalGreen({
    manifest: candidateFixture(),
    buildReport: reportFixture(stages),
    expectedStageNames: stages,
    artifactDigestMap: { 'dist/_artifacts/openfsn-ofsl-2.0.0.tgz': 'a'.repeat(64) },
  }), /AIAudit/u);
});

test('新CI复用候选只有15case原件reader完整通过才可签最终GREEN', () => {
  const stageNames = ['candidate:preflight', 'emit:compiler', 'emit:generator', 'ci', 'aiaudit'];
  const report = reportFixture(stageNames);
  report.stages.find((stage) => stage.name === 'ci').ciExecution = executedCiFixture(true);
  assert.ok(report.stages.find((stage) => stage.name === 'ci').ciExecution.verifiedReusedStages.length > 0);
  const manifest = candidateFixture();
  const args = { manifest, buildReport: report, expectedStageNames: stageNames, outputRoot: caseRoot,
    artifactDigestMap: { 'dist/sdk/a.js': 'a'.repeat(64) } };
  const result = createFinalGreen(args);
  assert.equal(result.receipt.coverage.migrationCases.caseCount, 15);
  const missingPath = resolve(caseRoot, 'reports/migrations/v2/contract-receipt.json');
  const bytes = readFileSync(missingPath);
  unlinkSync(missingPath);
  try { assert.throws(() => createFinalGreen(args), /ENOENT|15 case/u); }
  finally { writeFileSync(missingPath, bytes); }
});

test('post-cutover八case拒绝development、旧candidate、Source与r5manifest换绑', () => {
  const manifest = candidateFixture();
  const report = reportFixture(['candidate:preflight', 'emit:compiler', 'emit:generator', 'ci', 'aiaudit']);
  const reference = report.stages.find((stage) => stage.name === 'ci').ciExecution.reference;
  const path = resolve(ciRoot, reference.path);
  const executionBytes = readFileSync(path);
  const document = JSON.parse(executionBytes);
  const record = document.stages.find((stage) => stage.name === 'test:migration-modules-post-cutover');
  const rawPath = resolve(path, '..', record.raw.stdout.path);
  const rawBytes = readFileSync(rawPath);
  try {
    for (const [key, value] of [['mode', 'development'], ['candidateId', 'old-candidate'],
      ['sourceTreeDigest', 'f'.repeat(64)], ['manifestDigest', 'f'.repeat(64)]]) {
      const raw = JSON.parse(rawBytes);
      raw.currentBinding[key] = value;
      const changed = Buffer.from(JSON.stringify(raw));
      writeFileSync(rawPath, changed);
      record.raw.stdout = { ...record.raw.stdout, bytes: changed.length,
        sha256: createHash('sha256').update(changed).digest('hex') };
      const changedExecution = Buffer.from(JSON.stringify(document));
      writeFileSync(path, changedExecution);
      const alteredReport = structuredClone(report);
      alteredReport.stages.find((stage) => stage.name === 'ci').ciExecution.reference.sha256
        = createHash('sha256').update(changedExecution).digest('hex');
      assert.throws(() => readMigrationCaseCoverage({ manifest, buildReport: alteredReport,
        sourceRoot: ciRoot, outputRoot: caseRoot }), /Source\/candidate\/root身份漂移/u);
    }
  } finally { writeFileSync(rawPath, rawBytes); writeFileSync(path, executionBytes); }
});

function candidateFixture() {
  const fixture = migrationFixture();
  const manifest = {
    schemaVersion: 'ofsl-v2-migration-candidate-manifest-1',
    status: 'cutover-applied',
    manifestRevision: 5,
    previousManifestDigest: '0'.repeat(64),
    version: '2.0.0',
    releaseVersion: '2.0.0',
    againstVersion: '0.8.0',
    candidateId: 'ofsl-v2-fixture',
    migrationRunId: '1'.repeat(64),
    sourceCommit: '2'.repeat(40),
    sourceTreeDigest: '3'.repeat(64),
    cutoverDigest: '4'.repeat(64),
    dirtyState: { boundToCommit: true, sourceCommit: '2'.repeat(40) },
    requiredProfiles: ['crypto', 'filesystem', 'logger', 'ofstd'].map((profile) => ({ profile, contractUnits: [profile] })),
    receiptCoverageDigestMap: { ...fixture.coverageDigests, cutover: '7'.repeat(64), final: null },
    receipts: { ...fixture.receipts, finalReceipt: null },
  };
  return { ...manifest, manifestDigest: sha256OfCanonicalJson(manifest) };
}

let migrationModel;
function migrationFixture() {
  if (migrationModel) return migrationModel;
  mkdirSync(resolve(caseRoot, 'reports/migrations/v2/case-allocation'), { recursive: true });
  writeFileSync(resolve(caseRoot, 'README.md'), '仅FINAL模型测试夹具，原recorder/raw验证；不证明15case真实产品语义运行。\n');
  const allocationPath = 'reports/migrations/v2/case-allocation.json';
  const allocation = JSON.parse(readFileSync(resolve(ciRoot, allocationPath), 'utf8'));
  copyFileSync(resolve(ciRoot, allocationPath), resolve(caseRoot, allocationPath));
  const rows = allocation.parts.flatMap((part) => {
    copyFileSync(resolve(ciRoot, part.path), resolve(caseRoot, part.path));
    return readFileSync(resolve(caseRoot, part.path), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  });
  let predecessor = { migrationRunId: '1'.repeat(64), sourceTreeDigest: '3'.repeat(64),
    receiptCoverageDigestMap: { caseAllocation: allocation.caseAllocationDigest } };
  let layout = resolveRunnerLayout({ sourceRoot: ciRoot, args: ['--output-root', caseRoot] });
  let environment = migrationBehaviorContext({ sourceRoot: ciRoot,
    environment: createOfslOutputLayoutEnvironment(layout) }).environment;
  const evidence = {};
  const modelNested = (name = 'tests/ofstd/v2/check-random-get-kat.mjs', stdout = '仅reader模型子执行原件，不是产品语义证明\n', args) => {
    const profile = args ? 'modules-green' : 'migration-model';
    const stage = { name, command: process.execPath, cwd: ciRoot,
      args: args ?? [resolve(ciRoot, name), ...runnerLayoutArguments(layout.paths)] };
    const capture = createCiIdentityCapture({ sourceRoot: ciRoot, profile, stages: [stage], environment, layout });
    const recorder = createCiExecutionRecorder({ sourceRoot: ciRoot, profile, requiredStages: [name],
      evidenceParent: ciFixtureRoot, ...capture, executionBinding: migrationCaseBinding({ candidate: predecessor,
        sourceRoot: ciRoot, outputRoot: caseRoot }), replayOutput: false });
    recorder.onStageStart(stage);
    writeFileSync(recorder.stdio[1], stdout);
    recorder.onStageEnd({ ...stage, status: 0, elapsedMs: 0 });
    const completed = recorder.finish({ ok: true, elapsedMs: 0 });
    return ciExecutionReference({ sourceRoot: ciRoot, evidencePath: completed.evidencePath });
  };
  const recorded = (owner, result) => {
    const nested = owner === 'contract' ? [] : owner === 'modules-aggregate'
      ? MODULES_AGGREGATE_GROUPS.map((group) => modelNested(`modules-${group.label}`,
        'TAP version 13\nok 1 - 合成模型case\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n', [...group.args]))
      : [modelNested()];
    const value = recordMigrationOwnerOperation({ owner, candidate: predecessor, caseRows: rows,
      sourceRoot: ciRoot, outputRoot: caseRoot, environment, layout,
      stage: { name: owner, command: process.execPath, cwd: ciRoot,
        args: [resolve(ciRoot, owner === 'contract' ? 'tests/migration/v2/candidateMaterializer.mjs'
          : 'tests/modules/v2/run-modules-green.mjs'), ...runnerLayoutArguments(layout.paths)] },
      evidenceParent: ciFixtureRoot, operation: () => result, nestedExecutionReferences: () => nested });
    evidence[owner] = value.evidence;
    return value.result;
  };
  recorded('contract', { readbackDigest: 'd'.repeat(64), caseResults: caseIdsForDevelopmentStage('contract').map((caseId) => ({
    caseId, finalPolicy: 'readback', state: 'passed', targetRowCount: rows.find((row) => row.caseId === caseId).targetRowIds.length,
    actualRowsDigest: sha256OfCanonicalJson(rows.find((row) => row.caseId === caseId)),
  })) });
  const receipt = (scope, coverage, extra = {}) => {
    const body = { migrationRunId: predecessor.migrationRunId, previousManifestSnapshot: predecessor,
      coverage, coverageDigest: sha256OfCanonicalJson(coverage),
      caseExecutionEvidence: scope === 'contract' ? { contract: evidence.contract } : {}, ...extra };
    const value = { ...body, receiptDigest: sha256OfCanonicalJson(body) };
    writeFileSync(resolve(caseRoot, `reports/migrations/v2/${scope}-receipt.json`), JSON.stringify(value));
    return value;
  };
  const contract = receipt('contract', { readbackDigest: 'd'.repeat(64) });
  const ofstd = receipt('ofstd', {}, { contractReceipt: { receiptDigest: contract.receiptDigest } });
  const modules = receipt('modules', {}, { ofstdReceipt: { receiptDigest: ofstd.receiptDigest } });
  migrationModel = { coverageDigests: { caseAllocation: allocation.caseAllocationDigest, contract: contract.coverageDigest,
    ofstd: ofstd.coverageDigest, modules: modules.coverageDigest }, receipts: {
    contractReceipt: { receiptDigest: contract.receiptDigest }, ofstdReceipt: { receiptDigest: ofstd.receiptDigest },
    moduleReceipt: { receiptDigest: modules.receiptDigest } } };
  predecessor = candidateFixture();
  layout = resolveRunnerLayout({ sourceRoot: ciRoot, args: ['--output-root', caseRoot, '--mode', 'release',
    '--candidate-id', predecessor.candidateId] });
  environment = migrationBehaviorContext({ sourceRoot: ciRoot, environment: createOfslOutputLayoutEnvironment(layout) }).environment;
  for (const owner of ['ofstd-wave1', 'ofstd-wave2', 'ofstd-aggregate']) {
    const assigned = rows.filter((row) => row.developmentOwnerStage === owner);
    const summary = { schemaVersion: 'ofsl-ofstd-wave-receipt-v1', stage: owner, firstFailure: null,
      allocation: { targetRowCounts: Object.fromEntries(assigned.map((row) => [row.caseId, row.targetRowIds.length])),
        targetRowIdDigests: migrationCaseTargetDigests(rows, owner), methodAnchorCounts: { total: 106 },
        aggregate: { rowCount: 42, actionCounts: { delete: 24 }, unitCounts: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`unit${i}`, 1])) } },
      handlers: assigned.map((row) => ({ caseId: row.caseId, failures: [],
        steps: [{ status: 0, passed: true, executionReference: modelNested() }] })) };
    const stage = { name: owner, command: process.execPath, cwd: ciRoot,
      args: [resolve(ciRoot, 'tests/ofstd/v2/run-ofstd-wave.mjs'), `--stage=${owner}`, ...runnerLayoutArguments(layout.paths)] };
    const capture = createCiIdentityCapture({ sourceRoot: ciRoot, profile: 'ofstd-green', stages: [stage], environment, layout });
    const recorder = createCiExecutionRecorder({ sourceRoot: ciRoot, profile: 'ofstd-green', requiredStages: [owner],
      evidenceParent: ciFixtureRoot, ...capture, executionBinding: migrationCaseBinding({ candidate: predecessor,
        sourceRoot: ciRoot, outputRoot: caseRoot }), replayOutput: false });
    recorder.onStageStart(stage);
    writeFileSync(recorder.stdio[1], JSON.stringify(summary));
    recorder.onStageEnd({ ...stage, status: 0, elapsedMs: 0 });
    const completed = recorder.finish({ ok: true, elapsedMs: 0 });
    evidence[owner] = { reference: ciExecutionReference({ sourceRoot: ciRoot, evidencePath: completed.evidencePath }),
      caseTargetDigests: migrationCaseTargetDigests(rows, owner), resultDigest: normalizeWaveEvidence(summary).resultDigest };
  }
  ['crypto', 'filesystem', 'logger'].forEach((profile) => {
    const result = recorded(`modules-${profile}`, { profile, ...MODULES_PROFILE_EXPECTATIONS[profile], skippedVectorCount: 0 });
    assert.equal(result.profile, profile);
  });
  recorded('modules-aggregate', modulesAggregateModelFixture());
  const vectors = { total: 102, positive: 79, negative: 23, skipped: 0 };
  const bindingRaw = { schemaVersion: 'ofsl-ofstd-bindings-receipt-v2', stage: 'ofstd-bindings', failures: [],
    activeUnits: Array.from({ length: 12 }, (_, i) => `unit${i}`), coverage: { publicMethods: 220 },
    steps: [
      { step: 'typed-public-surface', status: 0, passed: true,
        stdout: 'OFSTD_BINDING_SURFACE units=12 methods=220 targets=2 vectors=112 rawHandle=0 stubs=0 failures=0' },
      { step: 'cpp-sdk-native-core', status: 0, passed: true,
        stdout: 'OFSTD_CPP_SDK_BINDING units=12 typedCollections=5 checks=16 failures=0' },
      { step: 'ts-sdk-wasm-parity', status: 0, passed: true,
        stdout: JSON.stringify({ vectors: { native: vectors, wasm: vectors, nativeSkipped: [], wasmSkipped: [], compared: 102 } }) },
    ] };
  const binding = { reference: modelNested('tests/ofstd/v2/run-ofstd-bindings.mjs', JSON.stringify(bindingRaw)),
    result: normalizeBindingEvidence(bindingRaw) };
  migrationModel.postResults = Object.fromEntries(['ofstd', 'modules'].map((scope) => [scope,
    createPostCutoverCaseResult({ scope, candidate: predecessor, layout, sourceRoot: ciRoot, outputRoot: caseRoot,
      caseExecutionEvidence: Object.fromEntries(Object.entries(evidence).filter(([owner]) => owner !== 'contract'
        && CASE_ALLOCATION_GRAPH[caseIdsForDevelopmentStage(owner)[0]].receiptScope === scope)),
      ...(scope === 'ofstd' ? { additionalEvidence: { bindings: binding } } : {}) })]));
  return migrationModel;
}

function reportFixture(stageNames) {
  return {
    version: '2.0.0',
    status: 'passed',
    durationMs: 10,
    error: null,
    stages: stageNames.map((name) => ({ name, status: 'passed', ...(name === 'ci' ? { ciExecution: executedCiFixture() } : {}) })),
  };
}

test('最终原字节绑定拒绝语义相同的manifest字节变化和final receipt字节变化', () => {
  withRawFixture(({ root, context, manifestPath, receiptPath, bind }) => {
    bind();
    const original = readFileSync(manifestPath);
    const manifest = JSON.parse(original);
    for (const bytes of [
      Buffer.from(JSON.stringify(manifest)),
      Buffer.from(original.toString().replaceAll('\n', '\r\n')),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), original]),
      original.subarray(0, original.length - 1),
    ]) {
      writeFileSync(manifestPath, bytes);
      assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
    }
    writeFileSync(manifestPath, original);
    const receipt = readFileSync(receiptPath);
    writeFileSync(receiptPath, Buffer.concat([receipt, Buffer.from('\n')]));
    assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
    writeFileSync(receiptPath, receipt);
    assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'GO');
    const binding = candidateGates.createFinalCandidateRawBinding(context);
    assert.equal(binding.finalManifest.sizeBytes, original.length);
    assert.equal(binding.finalManifest.sha256, createHash('sha256').update(original).digest('hex'));
    assert.equal(binding.finalReceipt.sizeBytes, receipt.length);
    assert.equal(binding.finalReceipt.sha256, createHash('sha256').update(receipt).digest('hex'));
    assert.equal(binding.finalManifest.manifestRevision, manifest.manifestRevision);
    assert.equal(binding.finalReceipt.receiptDigest, manifest.receipts.finalReceipt.receiptDigest);
    assert.equal(binding.outputRoot, '.');
    assert.equal(binding.sourceRoot, root.replaceAll('\\', '/'));
  });
});

test('最终原字节绑定缺失sidecar、身份错绑、降级和反向receipt锚漂移均拒绝', () => {
  withRawFixture(({ context, manifestPath, sidecarPath, bind }) => {
    assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
    bind();
    assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'GO');
    assert.equal(candidateGates.readFinalCandidateRawReceipt({ ...context, expectedCommit: 'f'.repeat(40) }).status, 'NO-GO');
    assert.equal(candidateGates.readFinalCandidateRawReceipt({ ...context, layout: {
      paths: { ...context.layout.paths, candidateId: 'another-candidate' },
    } }).status, 'NO-GO');
    const original = readFileSync(manifestPath);
    for (const mutate of [
      (value) => { value.status = 'cutover-applied'; },
      (value) => { value.receipts.finalReceipt.receiptDigest = 'f'.repeat(64); },
      (value) => { value.migrationRunId = 'f'.repeat(64); },
      (value) => { value.sourceTreeDigest = 'f'.repeat(64); },
      (value) => { value.cutoverDigest = 'f'.repeat(64); },
    ]) {
      const value = JSON.parse(original);
      mutate(value);
      const { manifestDigest: _digest, ...body } = value;
      value.manifestDigest = sha256OfCanonicalJson(body);
      writeFileSync(manifestPath, `${JSON.stringify(value, null, 2)}\n`);
      assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
    }
    writeFileSync(manifestPath, original);
    const detached = JSON.parse(readFileSync(sidecarPath));
    detached.sourceBinding.outputRoot = 'other';
    writeFileSync(sidecarPath, JSON.stringify(detached));
    assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
  });
});

test('最终原字节绑定拒绝跨root布局及Junction，并禁止覆盖已存在sidecar', () => {
  withRawFixture(({ root, context, manifestPath, sidecarPath, bind }) => {
    bind();
    const before = readFileSync(sidecarPath);
    assert.throws(() => candidateGates.assertFinalCandidateRawReceiptAvailable(context), /已存在|覆盖/u);
    assert.deepEqual(readFileSync(sidecarPath), before);
    unlinkSync(sidecarPath);
    symlinkSync(resolve(root, 'missing-sidecar-target'), sidecarPath, 'junction');
    try {
      assert.throws(() => candidateGates.assertFinalCandidateRawReceiptAvailable(context), /symlink|junction/iu);
      assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
    } finally { rmSync(sidecarPath); }
    assert.equal(candidateGates.readFinalCandidateRawReceipt({ ...context, layout: {
      paths: { ...context.layout.paths, outputBaseRoot: resolve(root, 'other') },
    } }).status, 'NO-GO');
    assert.equal(candidateGates.readFinalCandidateRawReceipt({ ...context, layout: {
      paths: { ...context.layout.paths, sdk: resolve(root, '..', 'outside') },
    } }).status, 'NO-GO');
    const bytes = readFileSync(manifestPath);
    unlinkSync(manifestPath);
    mkdirSync(manifestPath);
    assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
    rmSync(manifestPath, { recursive: true });
    writeFileSync(manifestPath, bytes);
    const junction = resolve(root, 'linked');
    symlinkSync(dirname(manifestPath), junction, 'junction');
    try {
      assert.equal(candidateGates.readFinalCandidateRawReceipt({ ...context, outputRoot: junction }).status, 'NO-GO');
    } finally { rmSync(junction); }
  });
});

test('generic writer 的exclusive选项保持已有字节且错误身份即使合法签名也被拒绝', () => {
  withRawFixture(({ context, sidecarPath, bind }) => {
    const first = bind();
    const bytes = readFileSync(sidecarPath);
    assert.deepEqual(bytes, Buffer.from(`${JSON.stringify(first.receipt, null, 2)}\n`));
    assert.throws(() => bind(), { code: 'EEXIST' });
    assert.deepEqual(readFileSync(sidecarPath), bytes);
    for (const overrides of [
      { candidateId: 'wrong-candidate' }, { outputRoot: 'other' }, { deliveryRoot: 'other/sdk' },
      { sourceRoot: 'other/source' }, { migrationRunId: 'f'.repeat(64) },
      { sourceTreeDigest: 'f'.repeat(64) }, { cutoverDigest: 'f'.repeat(64) },
    ]) {
      unlinkSync(sidecarPath);
      bind(overrides);
      assert.equal(candidateGates.readFinalCandidateRawReceipt(context).status, 'NO-GO');
    }
  });
});

function withRawFixture(run) {
  const parent = resolve('temp/p42-resume-cases-20261017');
  mkdirSync(parent, { recursive: true });
  writeFileSync(resolve(parent, 'README.md'), '本目录归B4最终原字节绑定开发所有；只含合成单测夹具和focused日志，不是正式验收证据。\n');
  const root = mkdtempSync(resolve(parent, 'raw-fixture-'));
  try {
    const manifestPath = resolve(root, 'reports/migrations/v2/candidate-manifest.json');
    const receiptPath = resolve(root, 'reports/migrations/v2/final-receipt.json');
    const stages = ['candidate:preflight', 'emit:compiler', 'emit:generator', 'ci', 'aiaudit'];
    assert.ok(finalModel, '原FINAL reader正例须先成功，原字节边界夹具才可复用其结果');
    const result = structuredClone(finalModel);
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, `${JSON.stringify(result.manifest, null, 2)}\n`);
    writeFileSync(receiptPath, `${JSON.stringify(result.receipt, null, 2)}\n`);
    const context = { rootDir: root, outputRoot: root, expectedCommit: result.manifest.sourceCommit, version: '2.0.0',
      layout: { paths: { sourceRoot: root, outputBaseRoot: root, mode: 'release', candidateId: result.manifest.candidateId,
        sdk: resolve(root, 'dist/candidates/2.0.0', result.manifest.candidateId, 'sdk') } } };
    const sidecarPath = resolve(root, candidateGates.FINAL_CANDIDATE_RAW_RECEIPT_PATH ?? 'reports/migrations/v2/final-raw-receipt.json');
    const bind = (overrides = {}) => {
      assert.equal(typeof candidateGates.createFinalCandidateRawBinding, 'function', '必须提供最终文件原字节绑定');
      return writeFormalGateReceipt({ receiptPath: sidecarPath, gateName: candidateGates.FINAL_CANDIDATE_RAW_GATE_NAME,
        commit: context.expectedCommit, command: { argv: ['final-candidate-raw-readback'] }, exitCode: 0,
        sourceBinding: { ...candidateGates.createFinalCandidateRawBinding(context), ...overrides } }, { rootDir: root, exclusive: true });
    };
    run({ root, context, manifestPath, receiptPath, sidecarPath, bind });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
