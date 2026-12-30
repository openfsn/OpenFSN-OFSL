import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';

import { runReleaseProcess, sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { releaseBindingAtRoot } from '../../../scripts/release/lib/release-binding.mjs';
import { buildCandidateStagePlan } from '../../../scripts/build/build-all.mjs';
import { validateContractTransition } from './contractReceiptModel.mjs';
import { validateOfstdTransition } from './ofstdReceiptModel.mjs';
import { transitionCandidateToModulesGreen, validateModulesTransition } from './modulesReceiptModel.mjs';
import { validateCutoverAppliedManifest } from './finalCandidateModel.mjs';
import { validateHistoricalFastStageCoverage, withHistoricalContractAuthority } from './historicalContractAuthority.mjs';

const REPORT_ROOT = 'reports/migrations/v2';
const MANIFEST_PATH = `${REPORT_ROOT}/candidate-manifest.json`;
const RECEIPTS = ['contract', 'ofstd', 'modules', 'cutover-ready', 'cutover'];

export function inspectFailedCandidateSuccessor({ root, sourceRoot, failedParentRoot }) {
  const commonDirectory = gitCommonDirectory(sourceRoot);
  const repositoryRoot = dirname(commonDirectory);
  const parentRoot = resolve(failedParentRoot);
  assertOrdinaryPath(repositoryRoot, parentRoot);
  assertContained(resolve(repositoryRoot, 'temp'), parentRoot);
  assertOrdinaryPath(repositoryRoot, root);
  assertFailedSuccessorWritePaths(root);
  assert.equal(isWithin(parentRoot, root) || isWithin(root, parentRoot), false,
    'failed successor 输出根不能覆盖父候选或包含父候选');
  assert.equal(existsSync(resolve(root, MANIFEST_PATH)), false, 'failed successor 必须使用无 current manifest 的新输出根');
  for (const path of [...RECEIPTS.map((name) => `${REPORT_ROOT}/${name}-receipt.json`),
    `${REPORT_ROOT}/final-receipt.json`, `${REPORT_ROOT}/.candidate-manifest.pending.json`]) {
    assert.equal(existsSync(resolve(root, path)), false, 'failed successor 新输出根不得已有其他候选 receipt 或暂存文件');
  }

  const files = [];
  const read = (path) => {
    const absolute = resolve(parentRoot, path);
    assertOrdinaryPath(parentRoot, absolute);
    const bytes = readFileSync(absolute);
    files.push({ sourcePath: absolute, path, bytes });
    return JSON.parse(bytes.toString('utf8'));
  };
  const parent = read(MANIFEST_PATH);
  assert.equal(parent.status, 'cutover-applied', 'failed 父候选必须是尚未成功的 cutover-applied');
  assert.match(parent.candidateId ?? '', /^ofsl-v2-[0-9a-f]{16}$/u, 'failed 父候选 candidateId 无效');
  const receipts = Object.fromEntries(RECEIPTS.map((name) => [name, read(`${REPORT_ROOT}/${name}-receipt.json`)]));
  const contractReceipt = receipts.contract;
  const ofstdReceipt = receipts.ofstd;
  const modulesReceipt = receipts.modules;
  const validateParentChain = (parentSourceRoot) => {
    validateContractTransition({ candidate: ofstdReceipt.previousManifestSnapshot, receipt: contractReceipt,
      root: parentRoot, sourceRoot: parentSourceRoot, allowHistoricalEvidence: true });
    validateOfstdTransition({ candidate: modulesReceipt.previousManifestSnapshot, receipt: ofstdReceipt, contractReceipt,
      root: parentRoot, sourceRoot: parentSourceRoot, allowHistoricalEvidence: true, allowHistoricalPerformance: true });
    const predecessor = transitionCandidateToModulesGreen({ candidate: modulesReceipt.previousManifestSnapshot,
      receipt: modulesReceipt, sourceRoot: parentSourceRoot, allowHistoricalEvidence: true, allowHistoricalPerformance: true });
    validateModulesTransition({ candidate: predecessor, receipt: modulesReceipt, ofstdReceipt, contractReceipt,
      root: parentRoot, sourceRoot: parentSourceRoot, allowHistoricalEvidence: true, allowHistoricalPerformance: true });
    for (const [name, receipt] of Object.entries(receipts)) {
      assertDigestObject(receipt, 'receiptDigest', `父 ${name} receipt`);
      assert.equal(receipt.migrationRunId, parent.migrationRunId, `父 ${name} migrationRunId 漂移`);
    }
    const ready = receipts['cutover-ready'];
    assertDigestObject(ready, 'coverageDigest', '父 CUTOVER_READY coverage', ready.coverage);
    assert.equal(ready.previousManifestDigest, predecessor.manifestDigest, '父 CUTOVER_READY predecessor 漂移');
    assert.equal(ready.candidateManifest?.manifestDigest, predecessor.manifestDigest, '父 CUTOVER_READY manifest 漂移');
    const cutover = receipts.cutover;
    assertDigestObject(cutover, 'coverageDigest', '父 CUTOVER_APPLIED coverage', cutover.coverage);
    validateCutoverAppliedManifest({ manifest: parent, predecessor, cutoverReadyReceipt: ready });
    assert.equal(cutover.receiptDigest, parent.receipts.cutoverReceipt.receiptDigest, '父 CUTOVER_APPLIED receipt 漂移');
    for (const key of ['candidateId', 'migrationRunId', 'sourceCommit', 'cutoverDigest']) {
      assert.equal(cutover[key], parent[key], `父 cutover ${key} 漂移`);
    }
    assert.equal(cutover.postCutoverSourceTreeDigest, parent.sourceTreeDigest, '父 cutover sourceTreeDigest 漂移');
    assert.equal(cutover.previousManifestDigest, predecessor.manifestDigest, '父 r3→r4→cutover digest chain 漂移');
    assert.equal(cutover.cutoverReadyReceiptDigest, ready.receiptDigest, '父 cutover-ready receipt 漂移');
    assert.equal(parent.receipts.finalReceipt, null, '成功父候选不得重建');
    assert.equal(parent.receiptCoverageDigestMap.final, null, '父候选不得已有 final coverage');
  };

  const buildPath = `reports/build/build-all-${parent.releaseVersion}.json`;
  const report = read(buildPath);
  assert.equal(report.status, 'failed', '父 build report 必须为 failed，成功报告不可恢复');
  assert.ok(report.error?.message, '父 failed build report 缺少失败原因');
  assert.equal(report.version, parent.releaseVersion, '父 failed build version 漂移');
  assert.ok(Array.isArray(report.stages) && report.stages.length > 0, '父 failed build report 缺少完整 DAG');
  assert.ok(report.stages.slice(0, -1).every(({ status }) => status === 'passed'), '父完整 DAG 前序 stage 必须通过');
  assert.equal(report.stages.at(-1).status, 'failed', '父完整 DAG 末阶段必须为 failed');
  const ci = report.stages.find(({ name }) => name === 'ci')?.ciExecution;
  const binding = ci?.executionBinding;
  assert.equal(binding?.candidateId, parent.candidateId, '父 failed build candidateId 绑定漂移');
  assert.equal(binding?.mode, 'release', '父 failed build mode 绑定漂移');
  assert.equal(resolve(binding?.outputRoot ?? ''), parentRoot, '父 failed build outputRoot 绑定漂移');
  const parentSourceRoot = resolve(binding?.sourceRoot ?? '');
  assertOrdinaryPath(repositoryRoot, parentSourceRoot);
  assert.equal(gitCommonDirectory(parentSourceRoot), commonDirectory, '父 Source 不属于当前 Git 仓库');
  assert.equal(git(parentSourceRoot, ['rev-parse', 'HEAD']), parent.sourceCommit, '父 Source commit 漂移');
  const releaseBinding = releaseBindingAtRoot(parent.releaseVersion, { rootDir: parentSourceRoot, commit: parent.sourceCommit });
  assert.ok(releaseBinding, '父候选缺少正式 source declaration');
  assert.deepEqual(report.releaseBinding, releaseBinding, '父 failed build releaseBinding 漂移');
  assert.equal(releaseBinding.sourceTree, parent.sourceTreeDigest, '父 failed build source tree 绑定漂移');
  const executionPath = resolve(parentSourceRoot, ci?.reference?.path ?? '');
  assertContained(parentRoot, executionPath);
  assertOrdinaryPath(parentRoot, executionPath);
  const executionBytes = readFileSync(executionPath);
  assert.equal(createHash('sha256').update(executionBytes).digest('hex'), ci.reference.sha256,
    '父 failed build CI 原件 digest 漂移');
  const execution = JSON.parse(executionBytes.toString('utf8'));
  assert.deepEqual(execution.executionBinding, binding, '父 failed build CI 原件身份漂移');
  assert.equal(execution.ok, true, '父 failed build CI 必须完整通过');
  if (parentSourceRoot === resolve(sourceRoot)) {
    const expected = buildCandidateStagePlan({ version: parent.releaseVersion, candidateManifest: parent, outputRoot: root });
    assert.deepEqual(report.stages.map(({ name }) => name), expected.stages.map(({ name }) => name),
      '父 failed build report 必须含完整 canonical DAG');
    validateParentChain(parentSourceRoot);
  } else withHistoricalContractAuthority({ sourceRoot: parentSourceRoot, sourceCommit: parent.sourceCommit,
    outputRoot: parentRoot, reference: ci.reference, candidateId: parent.candidateId }, (authority) => {
    assert.deepEqual(report.stages.map(({ name }) => name), authority.buildStageNames,
      '父 failed build report 必须含父 Source 完整 canonical DAG');
    validateHistoricalFastStageCoverage(execution, authority.fastStageNames);
    validateParentChain(parentSourceRoot);
  });
  const archiveRoot = resolve(root, REPORT_ROOT, 'candidates', parent.candidateId);
  assertOrdinaryPath(repositoryRoot, archiveRoot);
  assert.equal(existsSync(archiveRoot), false, '父候选历史归档已存在，拒绝重复 successor');
  return Object.freeze({ kind: 'failed-candidate-successor', parentManifestDigest: parent.manifestDigest,
    parentCandidateId: parent.candidateId, parent, contractReceipt, archiveRoot, files });
}

export function validateFailedSuccessorInputs({ candidate, transition, currentContractTestEvidence }) {
  const coverage = transition.contractReceipt.coverage;
  const protectedChanged = candidate.sourceTreeDigest !== coverage.sourceTreeDigest
    || candidate.generationRunId !== coverage.generationRunId
    || candidate.caseAllocation.caseAllocationDigest !== coverage.caseAllocationDigest;
  assert.equal(protectedChanged, true, '同 coverage 的 failed successor 尚不支持；不得猜测复用 migrationRunId');
  const previous = transition.contractReceipt.previousManifestSnapshot;
  const semanticInputs = ['aggregateSourceDigest', 'aggregateIdlDigest', 'aggregateArtifactDigest',
    'generatorDigestMap', 'templateDigestMap'];
  const substantiveChanged = candidate.generationRunId !== coverage.generationRunId
    || candidate.caseAllocation.caseAllocationDigest !== coverage.caseAllocationDigest
    || semanticInputs.some((key) => JSON.stringify(candidate[key]) !== JSON.stringify(previous[key]))
    || candidate.targetDecisions.aggregateDigest !== previous.targetDecisions.aggregateDigest
    || candidate.targetReadback.readbackDigest !== previous.targetReadback.readbackDigest;
  const previousTests = transition.contractReceipt.testEvidence.records.flatMap(({ tests }) => tests);
  const currentTests = currentContractTestEvidence.records.flatMap(({ tests }) => tests);
  const actualTestSourceChanged = currentTests.some(({ path, sha256 }) => (
    previousTests.some((old) => old.path === path && old.sha256 !== sha256)
  ));
  assert.equal(substantiveChanged || actualTestSourceChanged, true,
    '仅 commit/时间戳/anchor 或 inventory 身份变化不足以重建 contract run');
  assert.notEqual(candidate.migrationRunId, transition.parent.migrationRunId, 'failed successor 必须由 owner 分配新 migrationRunId');
  assert.equal(candidate.parentManifestDigest, transition.parentManifestDigest, 'failed successor parentManifestDigest 漂移');
  assert.equal(candidate.parentCandidateId, transition.parentCandidateId, 'failed successor parentCandidateId 漂移');
}

export function archiveFailedCandidateParent({ transition }) {
  for (const file of transition.files) {
    assertOrdinaryPath(dirname(transition.archiveRoot), resolve(transition.archiveRoot, file.path));
    assert.deepEqual(readFileSync(file.sourcePath), file.bytes, '归档前父候选原字节已变化');
  }
  mkdirSync(dirname(transition.archiveRoot), { recursive: true });
  mkdirSync(transition.archiveRoot);
  for (const file of transition.files) {
    const target = resolve(transition.archiveRoot, file.path === MANIFEST_PATH ? 'candidate-manifest.json' : file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.bytes, { flag: 'wx' });
  }
}

export function assertFailedSuccessorWritePaths(root) {
  for (const path of ['candidate-manifest.json', '.candidate-manifest.pending.json',
    'target-readback.json', 'case-allocation.json']) {
    assertOrdinaryPath(root, resolve(root, REPORT_ROOT, path));
  }
  for (const name of ['target-readback', 'case-allocation']) {
    const directory = resolve(root, REPORT_ROOT, name);
    assertOrdinaryPath(root, directory);
    if (!existsSync(directory)) continue;
    assert.equal(lstatSync(directory).isDirectory(), true, `failed successor shard 目标不是目录：${directory}`);
    for (const name of readdirSync(directory)) {
      if (!/^part-\d{3}\.jsonl$/u.test(name)) continue;
      const path = resolve(directory, name);
      assertOrdinaryPath(root, path);
      assert.equal(lstatSync(path).isFile(), true, `failed successor shard 目标不是普通文件：${path}`);
    }
  }
}

function assertDigestObject(value, field, label, payload = null) {
  const { [field]: digest, ...body } = value;
  assert.equal(digest, sha256OfCanonicalJson(payload ?? body), `${label} digest 漂移`);
}

function git(root, args) {
  const result = runReleaseProcess('git', ['-C', root, ...args], { cwd: process.cwd(), windowsHide: true });
  assert.equal(result.status, 0, `父候选 Git 身份无法核验：${result.stderr}`);
  return result.stdout.trim();
}

function gitCommonDirectory(root) {
  return resolve(git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
}

function assertOrdinaryPath(root, target) {
  assertContained(root, target);
  const absolute = resolve(target);
  let current = parse(absolute).root;
  for (const segment of relative(current, absolute).split(sep).filter(Boolean)) {
    current = resolve(current, segment);
    let stat;
    try { stat = lstatSync(current); } catch (error) { if (error.code === 'ENOENT') break; throw error; }
    assert.equal(stat.isSymbolicLink(), false, `父候选路径不得经过 Junction 或符号链接：${current}`);
  }
}

function assertContained(root, path) {
  assert.ok(isWithin(root, path), `父候选路径越界：${path}`);
}

function isWithin(root, path) {
  const relation = relative(resolve(root), resolve(path));
  return relation === '' || (!isAbsolute(relation) && relation !== '..' && !relation.startsWith(`..${sep}`));
}
