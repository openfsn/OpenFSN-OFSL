import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { inspectCandidateMaterializationStart } from './contractReceiptTransition.mjs';
import { repoRoot } from './inventoryModel.mjs';
import { archiveFailedCandidateParent, assertFailedSuccessorWritePaths, inspectFailedCandidateSuccessor, validateFailedSuccessorInputs } from './failedCandidateSuccessor.mjs';
import { createCutoverAppliedManifest, createCutoverReadyReceipt, createCutoverReceipt, validateCandidateParentIdentity } from './finalCandidateModel.mjs';
import { currentModulesReceiptModelInputs } from './currentReceiptModelFixture.mjs';
import { runReleaseProcess, sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { releaseBindingAtRoot } from '../../../scripts/release/lib/release-binding.mjs';
import { buildCandidateStagePlan } from '../../../scripts/build/build-all.mjs';
import { historicalContractAuthorityAtRoot, validateHistoricalFastStageCoverage, withHistoricalContractAuthority } from './historicalContractAuthority.mjs';
import { validateContractReceipt } from './contractReceiptModel.mjs';
import { validateContractTestEvidenceSnapshot, withEvidenceDigest } from './contractReceiptEvidence.mjs';
import { buildModulesProfileExpectations } from './modulesProfileExpectations.mjs';
import { transitionCandidateToModulesGreen, validateModulesReceipt } from './modulesReceiptModel.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';

const temporaryRoot = resolve(process.env.OPENFSN_FAILED_SUCCESSOR_TEST_TEMP_ROOT ?? resolve(repoRoot, 'temp/tests'));
const relation = relative(resolve(repoRoot, 'temp'), temporaryRoot);
assert.ok(!isAbsolute(relation) && relation !== '..' && !relation.startsWith(`..${sep}`));

test('真实冻结父链只消费自身批准、受管proof与完整原CI，拒绝跨Source和历史篡改', {
  skip: !process.env.OPENFSN_FAILED_SUCCESSOR_HISTORICAL_PARENT_ROOT,
}, () => {
  const parentRoot = resolve(process.env.OPENFSN_FAILED_SUCCESSOR_HISTORICAL_PARENT_ROOT);
  const transition = inspectFailedCandidateSuccessor({ root: temporaryRoot, sourceRoot: repoRoot, failedParentRoot: parentRoot });
  assert.equal(transition.parent.candidateId, transition.parentCandidateId);
  assert.equal(existsSync(resolve(temporaryRoot, 'reports')), false, '只读核验不得创建新候选或归档');
  const report = JSON.parse(readFileSync(resolve(parentRoot, `reports/build/build-all-${transition.parent.releaseVersion}.json`)));
  const ci = report.stages.find(({ name }) => name === 'ci').ciExecution;
  const sourceRoot = ci.executionBinding.sourceRoot;
  const currentExpectation = buildSourceTargetExpectation();
  assert.throws(() => validateContractReceipt(transition.contractReceipt, { sourceRoot, allowHistoricalEvidence: true }), /必须先绑定/u);
  withHistoricalContractAuthority({ sourceRoot, sourceCommit: transition.parent.sourceCommit,
    outputRoot: parentRoot, reference: ci.reference, candidateId: transition.parentCandidateId }, (authority) => {
    const modules = JSON.parse(readFileSync(resolve(parentRoot, 'reports/migrations/v2/modules-receipt.json')));
    const candidate = modules.previousManifestSnapshot;
    const options = { sourceRoot, allowHistoricalEvidence: true, candidate };
    const expectations = buildModulesProfileExpectations(options);
    assert.deepEqual(Object.fromEntries(Object.entries(expectations).map(([profile, value]) =>
      [profile, value.activeMethodCount])), { crypto: 70, filesystem: 11, logger: 1 });
    assert.equal(modules.coverage.activeMethodCount, 82);
    validateModulesReceipt(modules, { ...options, validatePredecessor: false, allowHistoricalPerformance: true });
    assert.doesNotThrow(() => transitionCandidateToModulesGreen({ ...options,
      receipt: modules, allowHistoricalPerformance: true }));
    assert.throws(() => validateModulesReceipt(modules, { ...options, sourceRoot: repoRoot,
      validatePredecessor: false, allowHistoricalPerformance: true }), /Source target/u);
    const currentTarget = { targetDecisions: { rowCount: currentExpectation.rowCount,
      aggregateDigest: sha256OfCanonicalJson(currentExpectation.rows) } };
    assert.throws(() => buildModulesProfileExpectations({ ...options, candidate: currentTarget }), /Source target/u);
    assert.throws(() => buildModulesProfileExpectations({ sourceRoot }), /历史 Source/u);
    validateContractReceipt(transition.contractReceipt, { sourceRoot, allowHistoricalEvidence: true });
    assert.throws(() => historicalContractAuthorityAtRoot(repoRoot), /跨 Source/u);
    assert.throws(() => validateContractReceipt(transition.contractReceipt, { sourceRoot: repoRoot, allowHistoricalEvidence: true }), /当前 Source/u);
    assert.throws(() => validateContractTestEvidenceSnapshot(transition.contractReceipt.testEvidence), /count\/parts/u);
    for (const mutate of [
      (value) => { value.records[0].tests[0].sha256 = '0'.repeat(64); },
      (value) => { value.planAcceptance.recordDigest = '0'.repeat(64); },
      (value) => { value.ciProof.afterHash = `sha256:${'0'.repeat(64)}`; },
      (value) => { value.records.find(({ id }) => id === 'ciFast').count += 1; },
    ]) {
      const changed = structuredClone(transition.contractReceipt.testEvidence);
      mutate(changed);
      assert.throws(() => validateContractTestEvidenceSnapshot(withEvidenceDigest(changed), { sourceRoot }), /父 Source/u);
    }
    const changed = structuredClone(transition.contractReceipt);
    changed.previousManifestSnapshot.targetDecisions.aggregateDigest = '0'.repeat(64);
    const { manifestDigest: _oldManifestDigest, ...snapshot } = changed.previousManifestSnapshot;
    changed.previousManifestSnapshot.manifestDigest = sha256OfCanonicalJson(snapshot);
    changed.previousManifestDigest = changed.previousManifestSnapshot.manifestDigest;
    changed.candidateManifest.manifestDigest = changed.previousManifestDigest;
    const { receiptDigest: _oldReceiptDigest, ...body } = changed;
    changed.receiptDigest = sha256OfCanonicalJson(body);
    assert.throws(() => validateContractReceipt(changed, { sourceRoot, allowHistoricalEvidence: true }), /批准 exact-set/u);
    assert.equal(Object.isFrozen(authority.expectation.rows[0].reviewProvenance.currentAuthority), true);
    assert.throws(() => { authority.expectation.rows[0].reviewProvenance.currentAuthority.sourceApprovalDigest = '0'.repeat(64); }, TypeError);
    const execution = JSON.parse(readFileSync(resolve(sourceRoot, ci.reference.path)));
    validateHistoricalFastStageCoverage(execution, authority.fastStageNames);
    for (const field of ['requiredStages', 'stages']) {
      const altered = structuredClone(execution);
      altered[field].splice(0, 1);
      assert.throws(() => validateHistoricalFastStageCoverage(altered, authority.fastStageNames), /fast stage 集合漂移/u);
    }
  });
  assert.throws(() => historicalContractAuthorityAtRoot(sourceRoot), /必须先绑定/u, '历史作用域结束必须撤销父权威');
  assert.throws(() => buildModulesProfileExpectations({ sourceRoot, allowHistoricalEvidence: true }), /必须先绑定/u);
});

test('failed successor 的父候选输入必须先验证，不能静默创建无亲缘的初始链', () => {
  mkdirSync(temporaryRoot, { recursive: true });
  const root = mkdtempSync(resolve(temporaryRoot, 'missing-parent-'));
  writeFileSync(resolve(root, 'README.md'), '本目录属于 failed successor 定向测试，退出后仅清理本目录。\n', { flag: 'wx' });
  try {
    assert.throws(() => inspectCandidateMaterializationStart({
      root,
      sourceRoot: repoRoot,
      currentGenerationRunId: 'a'.repeat(64),
      restartReason: null,
      failedParentRoot: resolve(root, 'missing-failed-parent'),
    }), /failed|父候选|ENOENT/u);
    assert.equal(existsSync(resolve(root, 'reports')), false, '父候选验证失败前不得写入输出');
  } finally {
    const contained = relative(temporaryRoot, root);
    assert.ok(contained !== '..' && !contained.startsWith(`..${sep}`));
    rmSync(root, { recursive: true, force: true });
  }
});

test('successor pending-R1 省略父参数的重复物化必须在写入前拒绝并保留原字节', () => {
  mkdirSync(temporaryRoot, { recursive: true });
  const root = mkdtempSync(resolve(temporaryRoot, 'pending-successor-'));
  writeFileSync(resolve(root, 'README.md'), '这是 pending successor 的拒绝模型，不是正式候选证据。\n', { flag: 'wx' });
  try {
    const pending = JSON.parse(readFileSync(resolve(repoRoot, 'reports/migrations/v2/contract-receipt.json'), 'utf8'))
      .previousManifestSnapshot;
    delete pending.manifestDigest;
    pending.parentCandidateId = 'ofsl-v2-1111111111111111';
    pending.parentManifestDigest = 'a'.repeat(64);
    pending.manifestDigest = sha256OfCanonicalJson(pending);
    const manifestPath = resolve(root, 'reports/migrations/v2/candidate-manifest.json');
    writeJson(manifestPath, pending);
    const original = readFileSync(manifestPath);
    assert.throws(() => inspectCandidateMaterializationStart({ root, sourceRoot: repoRoot,
      currentGenerationRunId: pending.generationRunId, restartReason: null }), /省略 failedParentRoot/u);
    assert.deepEqual(readFileSync(manifestPath), original);
    assert.equal(existsSync(resolve(root, 'reports/migrations/v2/target-readback.json')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('failed successor 核验原链并排他归档原字节，拒绝重复与覆盖父根', () => {
  withFailedParent(({ parentRoot, root, parent }) => {
    const transition = inspectFailedCandidateSuccessor({ root, sourceRoot: repoRoot, failedParentRoot: parentRoot });
    assert.equal(transition.parentCandidateId, parent.candidateId);
    assert.equal(transition.parentManifestDigest, parent.manifestDigest);
    archiveFailedCandidateParent({ transition });
    for (const file of transition.files) {
      const path = file.path === 'reports/migrations/v2/candidate-manifest.json' ? 'candidate-manifest.json' : file.path;
      assert.deepEqual(readFileSync(resolve(transition.archiveRoot, path)), file.bytes);
      assert.deepEqual(readFileSync(file.sourcePath), file.bytes, '归档不得改动父原件');
    }
    assert.equal(existsSync(resolve(root, 'reports/migrations/v2/candidate-manifest.json')), false);
    assert.throws(() => inspectFailedCandidateSuccessor({ root, sourceRoot: repoRoot, failedParentRoot: parentRoot }), /归档已存在/u);
    assert.throws(() => archiveFailedCandidateParent({ transition }), /EEXIST/u);
    assert.throws(() => inspectFailedCandidateSuccessor({ root: parentRoot, sourceRoot: repoRoot, failedParentRoot: parentRoot }), /覆盖父候选/u);
  });
});

test('failed successor 的分片、index与manifest写路径拒绝链接并保留父字节', () => {
  mkdirSync(temporaryRoot, { recursive: true });
  const base = mkdtempSync(resolve(temporaryRoot, 'linked-write-paths-'));
  writeFileSync(resolve(base, 'README.md'), '仅验证本轮候选写路径的链接边界，父目录是合成保护对象。\n', { flag: 'wx' });
  const parent = resolve(base, 'parent');
  const root = resolve(base, 'successor');
  const report = resolve(root, 'reports/migrations/v2');
  mkdirSync(parent);
  mkdirSync(report, { recursive: true });
  const frozen = Buffer.from('父候选分片原字节\n');
  const parentPart = resolve(parent, 'part-000.jsonl');
  writeFileSync(parentPart, frozen);
  try {
    for (const name of ['target-readback', 'case-allocation']) {
      const link = resolve(report, name);
      symlinkSync(parent, link, 'junction');
      try { assert.throws(() => assertFailedSuccessorWritePaths(root), /Junction/u); }
      finally { rmSync(link); }
      assert.deepEqual(readFileSync(parentPart), frozen);
      mkdirSync(link);
      const partLink = resolve(link, 'part-000.jsonl');
      symlinkSync(parent, partLink, 'junction');
      try { assert.throws(() => assertFailedSuccessorWritePaths(root), /Junction/u); }
      finally { rmSync(partLink); }
      assert.deepEqual(readFileSync(parentPart), frozen);
    }
    for (const name of ['target-readback.json', 'case-allocation.json', 'candidate-manifest.json', '.candidate-manifest.pending.json']) {
      const link = resolve(report, name);
      const missingTarget = resolve(parent, `missing-${name}`);
      symlinkSync(missingTarget, link, 'junction');
      assert.equal(existsSync(link), false, '悬空符号链接不能被 existsSync 误判为普通新路径');
      try { assert.throws(() => assertFailedSuccessorWritePaths(root), /Junction/u); }
      finally { rmSync(link); }
      assert.equal(existsSync(missingTarget), false, '拒绝前不得沿悬空链接创建父文件');
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('failed successor 对成功报告、缺失DAG、身份与父链篡改均在写盘前拒绝', () => {
  withFailedParent(({ parentRoot, root, report, parent }) => {
    const reportPath = resolve(parentRoot, 'reports/build/build-all-2.0.0.json');
    const manifestPath = resolve(parentRoot, 'reports/migrations/v2/candidate-manifest.json');
    for (const mutate of [
      (value) => { value.status = 'passed'; value.error = null; },
      (value) => { value.stages.pop(); },
      (value) => { value.stages.find(({ name }) => name === 'ci').ciExecution.executionBinding.candidateId = 'ofsl-v2-0000000000000000'; },
      (value) => { value.releaseBinding.sourceTree = '0'.repeat(64); },
    ]) {
      const changed = structuredClone(report);
      mutate(changed);
      writeJson(reportPath, changed);
      assert.throws(() => inspectFailedCandidateSuccessor({ root, sourceRoot: repoRoot, failedParentRoot: parentRoot }));
      assert.equal(existsSync(resolve(root, 'reports')), false, '父验证失败不得创建 current 或归档');
    }
    writeJson(reportPath, report);
    for (const mutate of [
      (value) => { value.status = 'final-green'; },
      (value) => { value.previousManifestDigest = '0'.repeat(64); },
      (value) => { value.manifestDigest = '0'.repeat(64); },
    ]) {
      const changed = structuredClone(parent);
      mutate(changed);
      writeJson(manifestPath, changed);
      assert.throws(() => inspectFailedCandidateSuccessor({ root, sourceRoot: repoRoot, failedParentRoot: parentRoot }));
      assert.equal(existsSync(resolve(root, 'reports')), false);
    }
  });
});

test('failed successor 拒绝链接父输入，不读取链接目标', () => {
  withFailedParent(({ parentRoot, root, base }) => {
    const link = resolve(base, 'linked-parent');
    symlinkSync(parentRoot, link, 'junction');
    try {
      assert.throws(() => inspectFailedCandidateSuccessor({ root, sourceRoot: repoRoot, failedParentRoot: link }), /Junction/u);
      assert.equal(existsSync(resolve(root, 'reports')), false);
    } finally { rmSync(link); }
  });
});

test('failed successor 只允许已证明的上游变化，新run与亲缘固定且新C不得等于父C', () => {
  withFailedParent(({ parentRoot, root }) => {
    const transition = inspectFailedCandidateSuccessor({ root, sourceRoot: repoRoot, failedParentRoot: parentRoot });
    const candidate = structuredClone(transition.contractReceipt.previousManifestSnapshot);
    Object.assign(candidate, { parentCandidateId: transition.parentCandidateId,
      parentManifestDigest: transition.parentManifestDigest, migrationRunId: 'b'.repeat(64) });
    const evidence = structuredClone(transition.contractReceipt.testEvidence);
    const validate = () => validateFailedSuccessorInputs({ candidate, transition, currentContractTestEvidence: evidence });
    assert.throws(validate, /同 coverage/u);
    candidate.sourceTreeDigest = 'c'.repeat(64);
    assert.throws(validate, /仅 commit/u, '只变化 inventory/commit 不足以通过');
    evidence.records[0].timestamp = '2026-10-23T00:00:00+08:00';
    evidence.recordDigest = 'd'.repeat(64);
    assert.throws(validate, /仅 commit/u, '只变化时间戳或受管记录摘要不足以通过');
    evidence.records[0].tests[0].sha256 = 'e'.repeat(64);
    validate();
    candidate.migrationRunId = transition.parent.migrationRunId;
    assert.throws(validate, /新 migrationRunId/u);
    candidate.migrationRunId = 'b'.repeat(64);
    candidate.parentManifestDigest = 'f'.repeat(64);
    assert.throws(validate, /parentManifestDigest/u);
    const final = { candidateId: transition.parentCandidateId, parentCandidateId: transition.parentCandidateId,
      parentManifestDigest: transition.parentManifestDigest };
    assert.throws(() => validateCandidateParentIdentity(final), /复用失败父/u);
    final.candidateId = 'ofsl-v2-2222222222222222';
    validateCandidateParentIdentity(final);
    for (const key of ['parentCandidateId', 'parentManifestDigest']) {
      const changed = { ...final };
      delete changed[key];
      assert.throws(() => validateCandidateParentIdentity(changed, final), /保持 predecessor/u);
      changed[key] = key === 'parentCandidateId' ? 'ofsl-v2-3333333333333333' : 'f'.repeat(64);
      assert.throws(() => validateCandidateParentIdentity(changed, final), /保持 predecessor/u);
    }
    assert.equal(existsSync(resolve(root, 'reports')), false, '纯验证不得创建新 current');
  });
});

function withFailedParent(run) {
  mkdirSync(temporaryRoot, { recursive: true });
  const base = mkdtempSync(resolve(temporaryRoot, 'failed-parent-model-'));
  writeFileSync(resolve(base, 'README.md'), '仅供失败候选owner回归的合成模型，不是正式候选执行或验收证据。\n', { flag: 'wx' });
  const parentRoot = resolve(base, 'parent');
  const root = resolve(base, 'successor');
  mkdirSync(parentRoot);
  mkdirSync(root);
  try {
    const reportRoot = 'reports/migrations/v2';
    const inputs = currentModulesReceiptModelInputs();
    const predecessor = inputs.candidate;
    const ready = createCutoverReadyReceipt({ ...inputs, allowHistoricalEvidence: true });
    for (const [name, receipt] of [['contract', inputs.contractReceipt], ['ofstd', inputs.ofstdReceipt],
      ['modules', inputs.modulesReceipt], ['cutover-ready', ready]]) {
      writeJson(resolve(parentRoot, `${reportRoot}/${name}-receipt.json`), receipt);
    }
    const sourceCommit = runReleaseProcess('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).stdout.trim();
    const releaseBinding = releaseBindingAtRoot('2.0.0', { rootDir: repoRoot, commit: sourceCommit });
    const cutoverDigest = sha256OfCanonicalJson({ syntheticFailedParent: base });
    const candidateId = `ofsl-v2-${cutoverDigest.slice(0, 16)}`;
    const parent = createCutoverAppliedManifest({ ...inputs, cutoverReadyReceipt: ready, sourceCommit,
      postCutoverSourceTreeDigest: releaseBinding.sourceTree, cutoverDigest, candidateId, version: '2.0.0',
      allowHistoricalEvidence: true });
    const oldSurface = inputs.oldSurfaceNegative;
    const cutover = createCutoverReceipt({ candidate: predecessor, cutoverReadyReceipt: ready, oldSurface,
      postCutoverSourceTreeDigest: parent.sourceTreeDigest, sourceCommit, cutoverDigest, candidateId,
      toolchain: parent.toolchain, version: '2.0.0', requiredProfiles: predecessor.requiredProfiles });
    Object.assign(parent.receipts.cutoverReceipt, { receiptDigest: cutover.receiptDigest, coverageDigest: cutover.coverageDigest });
    parent.receiptCoverageDigestMap.cutover = cutover.coverageDigest;
    writeJson(resolve(parentRoot, `${reportRoot}/candidate-manifest.json`), parent);
    writeJson(resolve(parentRoot, `${reportRoot}/cutover-receipt.json`), cutover);
    const executionBinding = { sourceRoot: repoRoot, outputRoot: parentRoot, mode: 'release', candidateId };
    const executionPath = resolve(parentRoot, 'reports/ci/model-execution.json');
    const executionBytes = Buffer.from(`${JSON.stringify({ ok: true, executionBinding })}\n`);
    mkdirSync(dirname(executionPath), { recursive: true });
    writeFileSync(executionPath, executionBytes);
    const plan = buildCandidateStagePlan({ version: '2.0.0', candidateManifest: parent, outputRoot: parentRoot });
    const report = { version: '2.0.0', status: 'failed', error: { message: '合成的末阶段失败，仅用于模型回归' }, releaseBinding,
      stages: plan.stages.map(({ name }, index) => ({ name, status: index === plan.stages.length - 1 ? 'failed' : 'passed',
        ...(name === 'ci' ? { ciExecution: { executionBinding, reference: {
          path: relative(repoRoot, executionPath).replaceAll('\\', '/'),
          sha256: createHash('sha256').update(executionBytes).digest('hex'),
        } } } : {}) })) };
    writeJson(resolve(parentRoot, 'reports/build/build-all-2.0.0.json'), report);
    run({ base, parentRoot, root, parent, report });
  } finally { rmSync(base, { recursive: true, force: true }); }
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
