import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { runTestProcess } from '../../framework/run-test-process.mjs';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { sourceTreeDigestAtCommit } from '../../../scripts/release/lib/release-binding.mjs';
import { validateOfstdReceipt } from './ofstdReceiptModel.mjs';
import { validateModulesReceipt } from './modulesReceiptModel.mjs';
import { readCiExecutionEvidence, readCiExecutionCoverage } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { CASE_ALLOCATION_GRAPH, caseIdsForDevelopmentStage } from './caseAllocationModel.mjs';
import { migrationCaseBinding } from './migrationCaseEvidence.mjs';
import { isReviewedCompileSourcePath, REVIEWED_COMPILE_BASELINE_COMMIT, validateReviewedCompileSourcePair } from './compileBudgetSourceAdmission.mjs';

export const LOCAL_PERFORMANCE_AUTH_PATH = 'OPENFSN_LOCAL_PERFORMANCE_AUTH_PATH';
export const LOCAL_PERFORMANCE_AUTH_SHA256 = 'OPENFSN_LOCAL_PERFORMANCE_AUTH_SHA256';
export const LOCAL_PERFORMANCE_WATCHDOG_MS = 900_000;
const BUDGETS = Object.freeze({ ofstd: 540_000, modules: 120_000 });
const ACCEPTANCE_FILES = new Set([
  'tests/migration/v2/localPerformanceAcceptance.mjs',
  'tests/migration/v2/localPerformanceAcceptance.test.mjs',
  'tests/migration/v2/buildCommandWatchdogAcceptance.test.mjs',
  'tests/migration/v2/compileBudgetSourceAdmission.mjs',
  'tests/migration/v2/compileBudgetSourceAdmission.test.mjs',
  'tests/native/nativeBuildTimeout.test.mjs',
  'tests/migration/v2/finalCandidateModel.mjs',
  'tests/migration/v2/runFinalCandidateOutputRoot.test.mjs',
  'tests/migration/v2/ofstdReceiptHandoff.test.mjs',
  'tests/ofstd/v2/run-ofstd-green.mjs', 'tests/modules/v2/run-modules-green.mjs',
  'tests/ofstd/v2/run-ofstd-bindings.mjs', 'tests/ofstd/v2/run-ofstd-bindings-order.test.mjs',
  'tests/migration/v2/ofstdReceiptModel.mjs', 'tests/migration/v2/modulesReceiptModel.mjs',
  'scripts/ci/ofsl-ci.mjs', 'tests/runtime/ofstdCompositionBuildGraph.test.mjs',
  'scripts/ci/ofsl-ci-stages.mjs', 'tests/migration/v2/contractReceiptEvidence.mjs',
  'tests/build/ci-profile-contract.test.mjs', 'tests/release/ofstdEvidenceBlockers.test.mjs',
  'docs/_tooling/plan/0045-plan0042-batched-closure-goal-plan.md',
  'reports/release/2.0.0/source-declaration.json',
]);

// 仅验证本次 Root 决定；功能执行仍由原 runner 和 receipt model 负责。
export function createLocalPerformanceEvidence({ scope, performance, candidate, currentResults,
  sourceRoot = process.cwd(), outputRoot = process.cwd(), environment = process.env, caseExecutionEvidence }) {
  assert.ok(Object.hasOwn(BUDGETS, scope), '本机性能接受 scope 无效');
  assert.ok(Number.isFinite(performance?.totalDurationMs) && performance.totalDurationMs >= 0,
    '本机性能实际耗时必须为非负有限数');
  const decision = readDecision({ scope, candidate, sourceRoot, outputRoot, environment });
  if (decision && decision.mode !== 'strict-original') {
    resolveLocalPerformanceProducer({ scope, candidate, sourceRoot, outputRoot, caseExecutionEvidence });
  }
  if (!decision || decision.mode === 'strict-original') {
    if (decision) assert.ok(!Object.hasOwn(performance, 'baselineAccepted') && !Object.hasOwn(performance, 'localPerformanceAcceptance'),
      '严格原预算模式不得携带基线接受标记');
    assert.ok(performance.totalDurationMs <= BUDGETS[scope], `${scope} 性能超过原预算 ${BUDGETS[scope]}ms：实际 ${performance.totalDurationMs}ms，超出 ${performance.totalDurationMs - BUDGETS[scope]}ms`);
    return performance;
  }
  return acceptLocalPerformanceDecision({ scope, performance, candidate, currentResults, decision });
}

// 纯判定便于以短夹具验证；真实入口只传入 readDecision 核验后的原件。
export function acceptLocalPerformanceDecision({ scope, performance, candidate, currentResults, decision }) {
  assert.notEqual(decision.mode, 'strict-original', '严格原预算模式不得接受基线');
  assert.ok(Object.hasOwn(BUDGETS, scope), '本机性能接受 scope 无效');
  assert.ok(Number.isFinite(performance?.totalDurationMs) && performance.totalDurationMs >= 0,
    '本机性能实际耗时必须为非负有限数');
  assert.ok(performance.totalDurationMs <= LOCAL_PERFORMANCE_WATCHDOG_MS, '本机性能接受超过900s过程上限');
  assert.ok(decision.receipt.performanceEvidence?.totalDurationMs > 0
    && decision.receipt.performanceEvidence.totalDurationMs <= BUDGETS[scope], '性能基线没有在原预算内真实达标');
  if (scope === 'ofstd') assert.deepEqual(Object.values(performance.stageModes ?? {}).sort(),
    ['executed', 'executed', 'executed', 'executed'], '本次OFSTD性能接受必须四stage真实执行');
  assertCurrentResult(scope, currentResults, decision.receipt);
  return { ...performance, baselineAccepted: true, localPerformanceAcceptance: {
    schemaVersion: 'ofsl-plan0045-local-performance-acceptance-1', scope,
    authorization: decision.authorization,
    source: decision.source,
    candidate: candidateBinding(candidate),
    baseline: { ...decision.baseline, receiptDigest: decision.receipt.receiptDigest,
      totalDurationMs: decision.receipt.performanceEvidence.totalDurationMs, budgetMs: BUDGETS[scope] },
    sourceReview: decision.sourceReview,
    originalToolMetadataComplete: decision.originalToolMetadataComplete,
    processWatchdogMs: LOCAL_PERFORMANCE_WATCHDOG_MS,
  } };
}

export function validateLocalPerformanceEvidence(options) {
  const { performance } = options;
  if (performance?.baselineAccepted === undefined && performance?.localPerformanceAcceptance === undefined) {
    assert.ok(!Object.hasOwn(performance ?? {}, 'baselineAccepted') && !Object.hasOwn(performance ?? {}, 'localPerformanceAcceptance'),
      '严格原预算模式不得携带基线接受标记');
    assert.ok(Object.hasOwn(BUDGETS, options.scope), '本机性能接受 scope 无效');
    assert.ok(Number.isFinite(performance?.totalDurationMs) && performance.totalDurationMs >= 0,
      '本机性能实际耗时必须为非负有限数');
    if (options.scope === 'modules') assert.equal(performance.budgetMs, BUDGETS.modules, 'modules 性能原预算不得改变');
    assert.ok(performance.totalDurationMs <= BUDGETS[options.scope],
      `${options.scope} 性能超过原预算 ${BUDGETS[options.scope]}ms`);
    return;
  }
  assert.equal(performance.baselineAccepted, true, '本机性能接受标记无效');
  const { baselineAccepted: _accepted, localPerformanceAcceptance: _decision, ...actual } = performance;
  // 快照/投影只读原producer的证据；reader目录不因此获得生成授权。
  const outputRoot = (options.environment ?? process.env)[LOCAL_PERFORMANCE_AUTH_PATH]
    ? resolveLocalPerformanceProducer({ scope: options.scope, candidate: options.candidate,
      sourceRoot: options.sourceRoot, caseExecutionEvidence: options.caseExecutionEvidence,
      outputRoot: options.producerOutputRoot }) : options.outputRoot;
  const expected = createLocalPerformanceEvidence({ ...options, outputRoot, performance: actual });
  assert.equal(expected.baselineAccepted, true, '本机性能接受缺少当前 Root 授权');
  assert.deepEqual(performance, expected, '本机性能接受证据漂移');
}

export function resolveLocalPerformanceProducer({ scope, candidate, sourceRoot, outputRoot: expectedOutputRoot, caseExecutionEvidence }) {
  const owners = [...new Set(Object.values(CASE_ALLOCATION_GRAPH)
    .filter((row) => row.receiptScope === scope).map((row) => row.developmentOwnerStage))].sort();
  assert.ok(owners.length > 0, '本机性能执行scope无效');
  assert.deepEqual(Object.keys(caseExecutionEvidence ?? {}).sort(), owners, '本机性能原执行owner集合漂移');
  let outputRoot;
  for (const owner of owners) {
    const reference = caseExecutionEvidence[owner].reference;
    const loaded = readCiExecutionEvidence({ sourceRoot, evidencePath: reference?.path, expectedDigest: reference?.sha256 });
    const producerRoot = loaded.evidence.executionBinding?.outputRoot;
    assert.ok(isAbsolute(producerRoot ?? ''), '本机性能原执行缺少producer输出根');
    if (outputRoot === undefined) outputRoot = resolve(producerRoot);
    assert.equal(resolve(producerRoot), outputRoot, '本机性能原执行producer输出根不一致');
    const coverage = readCiExecutionCoverage({ sourceRoot, reference, requiredStages: [owner],
      requiredCases: caseIdsForDevelopmentStage(owner), currentStages: loaded.evidence.stages,
      expectedBinding: migrationCaseBinding({ candidate, sourceRoot, outputRoot }) });
    assert.equal(coverage.executionComplete, true, '本机性能原执行不完整');
    assert.deepEqual(coverage.verifiedReusedStages, [], '本机性能接受必须使用本次真实执行');
    assert.deepEqual(coverage.optionalSkippedStages, [], '本机性能原执行不得跳过');
  }
  if (expectedOutputRoot !== undefined) assert.equal(resolve(expectedOutputRoot), outputRoot,
    '本机性能生成端必须使用原执行producer输出根');
  return outputRoot;
}

export function localPerformanceWatchdogMs({ stageName, sourceRoot, outputRoot, environment = process.env }) {
  const scope = { 'test:migration-ofstd-post-cutover': 'ofstd',
    'test:migration-modules-post-cutover': 'modules' }[stageName];
  if (!scope || !environment[LOCAL_PERFORMANCE_AUTH_PATH]) return undefined;
  const candidate = readJson(resolve(outputRoot, 'reports/migrations/v2/candidate-manifest.json'));
  assert.ok(readDecision({ scope, candidate, sourceRoot, outputRoot, environment }), '本机过程上限缺少授权');
  return LOCAL_PERFORMANCE_WATCHDOG_MS;
}

export function verifyLocalPerformanceAuthorization(options) {
  return readDecision({ sourceRoot: process.cwd(), outputRoot: process.cwd(), environment: process.env, ...options });
}

function readDecision({ scope, candidate, sourceRoot, outputRoot, environment }) {
  const path = environment[LOCAL_PERFORMANCE_AUTH_PATH];
  const digest = environment[LOCAL_PERFORMANCE_AUTH_SHA256];
  if (!path && !digest) return null;
  assert.ok(path && digest && isAbsolute(path), '本机性能授权必须同时提供绝对路径和原始SHA256');
  const authorization = { path: resolve(path), sha256: digest };
  const auth = readReference(authorization);
  const policy = auth.localPerformanceAcceptance;
  assert.equal(policy?.schemaVersion, 'ofsl-plan0045-local-performance-policy-1', '本机性能授权 schema 无效');
  assert.equal(policy.plan, 'Plan0045', '本机性能授权仅适用Plan0045');
  assert.ok(policy.mode === undefined || policy.mode === 'strict-original', '本机性能授权模式无效');
  assert.deepEqual(policy.budgetMs, BUDGETS, '本机性能原预算不得改变');
  assert.equal(policy.processWatchdogMs, LOCAL_PERFORMANCE_WATCHDOG_MS, '本机性能过程上限不得改变');
  assert.ok(Array.isArray(policy.outputRoots) && policy.outputRoots.length === 2
    && policy.outputRoots.every((root) => isAbsolute(root))
    && new Set(policy.outputRoots.map((root) => resolve(root))).size === 2, '性能接受必须精确声明两个独立A/B输出根');
  assert.ok(policy.outputRoots?.some((root) => resolve(root) === resolve(outputRoot)), '本机性能输出身份未获授权');
  const source = readSource(auth, sourceRoot);
  assert.equal(candidate.baseSourceCommit, source.sourceCommit, '本机性能candidate baseSourceCommit漂移');
  if (candidate.sourceCommit !== null) assert.equal(candidate.sourceCommit, source.sourceCommit, '本机性能candidate Source漂移');
  assert.match(candidate.migrationRunId ?? '', /^[a-f0-9]{64}$/u, '本机性能migrationRunId无效');
  assert.match(candidate.manifestDigest ?? '', /^[a-f0-9]{64}$/u, '本机性能manifestDigest无效');
  if (policy.mode === 'strict-original') {
    for (const field of ['baselineSource', 'baselineReceipts', 'sourceReview']) {
      assert.equal(Object.hasOwn(policy, field), false, `严格原预算模式禁止基线字段：${field}`);
    }
    assert.equal(candidate.toolchainVersions?.node, process.version, '本机性能Node实际版本漂移');
    return { mode: policy.mode, authorization, source };
  }
  const baselineSource = policy.baselineSource;
  readSource(baselineSource, baselineSource.sourceRoot);
  assert.notEqual(baselineSource.sourceCommit, source.sourceCommit, '性能基线必须来自先前独立Source');
  const sourceReview = policy.sourceReview;
  const review = readReference(sourceReview);
  const changes = readSourceChanges({ source, baselineSource });
  validateLocalPerformanceSourceChanges({ actual: changes, approved: review.sourceChanges, source, baselineSource });
  assert.equal(review.baselineSourceCommit, baselineSource.sourceCommit, '本机性能review旧Source漂移');
  assert.equal(review.sourceCommit, source.sourceCommit, '本机性能review当前Source漂移');
  const baseline = policy.baselineReceipts?.[scope];
  const receipt = readReference(baseline);
  assert.equal(receipt.performanceEvidence?.baselineAccepted, undefined, '性能基线不能递归借用接受记录');
  assert.equal(receipt.performanceEvidence?.localPerformanceAcceptance, undefined, '性能基线不能递归借用接受记录');
  assert.ok(receipt.performanceEvidence?.totalDurationMs > 0
    && receipt.performanceEvidence.totalDurationMs <= BUDGETS[scope], '性能基线没有在原预算内真实达标');
  if (scope === 'modules') assert.equal(receipt.performanceEvidence.budgetMs, BUDGETS.modules,
    'modules性能基线原预算漂移');
  assert.equal(receipt.previousManifestSnapshot.baseSourceCommit, baselineSource.sourceCommit,
    '性能基线receipt未绑定原Source');
  validateRecordedPerformanceTools(receipt.previousManifestSnapshot.toolchainVersions, candidate.toolchainVersions);
  assert.equal(candidate.toolchainVersions?.node, process.version, '本机性能Node实际版本漂移');
  if (scope === 'ofstd') validateOfstdReceipt(receipt, { candidate: receipt.previousManifestSnapshot,
    validateContractReceipt: false, sourceRoot: baselineSource.sourceRoot });
  // 完整差异已排除契约/registry/向量变化，复用当前唯一正式期望；不伪造旧完整CI作用域。
  else validateModulesReceipt(receipt, { candidate: receipt.previousManifestSnapshot,
    validatePredecessor: false, sourceRoot });
  const records = verifyLocalPerformanceBaseline({ scope, receipt, baseline, baselineSource });
  return { authorization, source, sourceReview, baseline: { path: baseline.path, sha256: baseline.sha256 }, receipt,
    originalToolMetadataComplete: records.every((record) => record.identity?.tools?.complete === true) };
}

export function validateRecordedPerformanceTools(recorded, current) {
  assert.ok(recorded && typeof recorded === 'object' && !Array.isArray(recorded)
    && current && typeof current === 'object' && !Array.isArray(current), '本机性能工具链版本漂移');
  assert.ok(Object.hasOwn(recorded, 'node'), '本机性能工具链版本漂移：基线缺少node');
  // 旧阶段只证明已记录字段；后续补充元数据不提升旧工具证明的完整性。
  for (const [name, version] of Object.entries(recorded)) {
    assert.ok(Object.hasOwn(current, name), `本机性能工具链版本漂移：缺少${name}`);
    assert.deepEqual(current[name], version, `本机性能工具链版本漂移：${name}`);
  }
}

function readSource(value, root) {
  assert.ok(isAbsolute(root ?? '') && resolve(value.sourceRoot) === resolve(root), '性能接受Source根漂移');
  assert.match(value.sourceCommit ?? '', /^[a-f0-9]{40}$/u, '性能接受Source commit无效');
  assert.equal(git(root, ['rev-parse', 'HEAD']).toString('utf8').trim(), value.sourceCommit, '性能接受Source HEAD漂移');
  assert.equal(git(root, ['status', '--porcelain=v1', '--untracked-files=no']).length, 0, '性能接受Source tracked dirty');
  const anchorPath = value.binding?.anchorPath;
  assert.equal(anchorPath, 'reports/release/2.0.0/source-declaration.json', '性能接受Source anchor路径无效');
  const anchor = readReference({ path: resolve(root, anchorPath), sha256: value.rawAnchorSha256 });
  assert.equal(anchor.sessionId, value.binding.sessionId, '性能接受Source session漂移');
  assert.equal(anchor.sourceTree, value.binding.sourceTree, '性能接受Source tree漂移');
  assert.equal(sourceTreeDigestAtCommit(root, value.sourceCommit, anchorPath), anchor.sourceTree,
    '性能接受Source tree未绑定正式Git算法');
  return { sourceRoot: resolve(root), sourceCommit: value.sourceCommit,
    binding: value.binding, rawAnchorSha256: value.rawAnchorSha256 };
}

export function readSourceChanges({ source, baselineSource }) {
  const names = git(source.sourceRoot, ['diff', '--name-only', '--no-renames', '-z',
    baselineSource.sourceCommit, source.sourceCommit]).toString('utf8').split('\0').filter(Boolean).sort();
  const beforeBlobs = gitBlobs(baselineSource.sourceRoot, baselineSource.sourceCommit, names);
  const afterBlobs = gitBlobs(source.sourceRoot, source.sourceCommit, names);
  return names.map((path) => {
    const before = beforeBlobs.get(path);
    const after = afterBlobs.get(path);
    if (before !== null) assert.equal(fileSha(resolve(baselineSource.sourceRoot, path)), before,
      `性能基线Source原始字节漂移：${path}`);
    if (after !== null) assert.equal(fileSha(resolve(source.sourceRoot, path)), after,
      `性能接受Source原始字节漂移：${path}`);
    return { path, beforeSha256: before, afterSha256: after };
  });
}

export function validateLocalPerformanceSourceChanges({ actual, approved, source, baselineSource }) {
  assert.ok(Array.isArray(approved) && approved.length > 0, '性能接受缺少逐文件Root批准');
  const reviewed = approved.filter((change) => isReviewedCompileSourcePath(change.path));
  let reviewedBefore, reviewedAfter;
  if (reviewed.length > 0) {
    assert.ok(source && baselineSource, '编译批次准入缺少真实Source证明');
    assert.equal(baselineSource.sourceCommit, REVIEWED_COMPILE_BASELINE_COMMIT, '编译批次原基线Source漂移');
    for (const entry of [source, baselineSource]) assert.ok(isAbsolute(entry.sourceRoot ?? '')
      && /^[a-f0-9]{40}$/u.test(entry.sourceCommit ?? ''), '编译批次准入缺少真实Source证明');
    const paths = reviewed.map((change) => change.path);
    reviewedBefore = gitBlobs(baselineSource.sourceRoot, baselineSource.sourceCommit, paths);
    reviewedAfter = gitBlobs(source.sourceRoot, source.sourceCommit, paths);
  }
  for (const change of approved) {
    assert.ok(ACCEPTANCE_FILES.has(change.path)
      || ((Object.hasOwn(BUILD_COMMAND_WATCHDOG_CHANGES, change.path) || isReviewedCompileSourcePath(change.path)) && source && baselineSource)
      || /^\.openfsn\/aiaudit\/doc-ops\/[^/]+\.json$/u.test(change.path),
    `性能接受禁止实现/向量/构建变更：${change.path}`);
    for (const value of [change.beforeSha256, change.afterSha256]) {
      assert.ok(value === null || /^[a-f0-9]{64}$/u.test(value), '性能接受变更原始SHA256无效');
    }
    if (isReviewedCompileSourcePath(change.path)) {
      assert.deepEqual([reviewedBefore.get(change.path), reviewedAfter.get(change.path)],
        [change.beforeSha256, change.afterSha256], '编译批次真实Git原字节摘要不匹配');
      validateReviewedCompileSourcePair(change);
    } else if (Object.hasOwn(BUILD_COMMAND_WATCHDOG_CHANGES, change.path)) {
      const bytes = [baselineSource, source].map((entry) => {
        assert.ok(isAbsolute(entry.sourceRoot ?? '') && /^[a-f0-9]{40}$/u.test(entry.sourceCommit ?? ''),
          '性能接受构建过程预算缺少真实Source证明');
        return git(entry.sourceRoot, ['cat-file', 'blob', `${entry.sourceCommit}:${change.path}`]);
      });
      assert.deepEqual(bytes.map(sha), [change.beforeSha256, change.afterSha256], '性能接受构建预算原始blob摘要不匹配');
      validateBuildCommandWatchdogChange(change.path, ...bytes);
    }
  }
  assert.deepEqual(actual, approved, '性能接受Source逐文件批准与实际差异不符');
}

// 仅准既有构建owner的固定预算替换；BOM、换行和其余原始字节必须保持。
const BUILD_COMMAND_WATCHDOG_CHANGES = Object.freeze({
  'scripts/wasm/build-module-wasm.mjs': [
    ['const WASM_BUILD_COMMAND_TIMEOUT_MS', 'const WASM_BUILD_COMMAND_TIMEOUT_MS = 300_000;',
      'const WASM_BUILD_COMMAND_TIMEOUT_MS = 400_000;'],
  ],
  'scripts/native/native-build-timeout.mjs': [
    ['const DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS', 'export const DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS = 900_000;',
      'export const DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS = 700_000;'],
  ],
  'scripts/native/run-with-vcvars.mjs': [
    ['import { createNativeVcvarsSessionBinding,', 'import { createNativeVcvarsSessionBinding,',
      "import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from './native-build-timeout.mjs';\nimport { createNativeVcvarsSessionBinding,"],
    ["label = 'MSVC compile',\n  env = process.env,\n  timeout =",
      "  label = 'MSVC compile',\n  env = process.env,\n  timeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS,",
      "  label = 'MSVC compile',\n  env = process.env,\n  timeout = DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS,"],
    ['compileTimeout =', '  compileTimeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS,',
      '  compileTimeout = DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS,'],
    ["runNativeProcess(compiler, ['--version']",
      "runNativeProcess(compiler, ['--version'], { env, timeout: job.compileTimeout })",
      "runNativeProcess(compiler, ['--version'], { env, timeout: Math.min(job.compileTimeout, DEFAULT_NATIVE_COMMAND_TIMEOUT_MS) })"],
  ],
});

export function validateBuildCommandWatchdogChange(path, before, after) {
  assert.ok(Buffer.isBuffer(before) && Buffer.isBuffer(after), '构建过程预算必须核验原始字节');
  assert.ok(Object.hasOwn(BUILD_COMMAND_WATCHDOG_CHANGES, path), '构建过程预算路径未获批准');
  if (path === 'scripts/native/run-with-vcvars.mjs') {
    assert.equal(before.indexOf(Buffer.from('DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS')), -1,
      'Native fixture原件不得已有预算导入或默认参数');
  }
  let expected = before;
  for (const [marker, oldText, newText] of BUILD_COMMAND_WATCHDOG_CHANGES[path]) {
    const declaration = Buffer.from(marker), oldValue = Buffer.from(oldText), newValue = Buffer.from(newText);
    const start = expected.indexOf(oldValue);
    const markerStart = expected.indexOf(declaration);
    assert.ok(start >= 0 && markerStart >= start && markerStart < start + oldValue.length
      && expected.lastIndexOf(declaration) === markerStart, '构建过程预算原值或声明不唯一');
    expected = Buffer.concat([expected.subarray(0, start), newValue, expected.subarray(start + oldValue.length)]);
  }
  assert.ok(expected.equals(after), '构建仅允许已批准预算的精确原字节替换');
}

export function verifyLocalPerformanceBaseline({ scope, receipt, baseline, baselineSource }) {
  let references;
  if (scope === 'ofstd') {
    assert.deepEqual(Object.values(receipt.performanceEvidence.stageModes).sort(),
      ['executed', 'executed', 'executed', 'executed'], 'OFSTD性能基线必须四stage真实执行');
    const cache = readReference(baseline.stageCache);
    const { cacheDigest, ...body } = cache;
    assert.equal(cacheDigest, sha256OfCanonicalJson(body), '性能基线stage cache摘要漂移');
    assert.deepEqual(Object.keys(cache.stages).sort(), ['aggregate', 'bindings', 'wave1', 'wave2'], '性能基线stage集合漂移');
    const outputRoot = dirname(dirname(dirname(dirname(baseline.path))));
    references = Object.values(cache.stages).map((entry) => ({ ...entry.execution,
      path: contained(outputRoot, entry.execution.path) }));
  } else references = Object.values(receipt.caseExecutionEvidence ?? {}).map((entry) => ({
    ...entry.reference, path: contained(baselineSource.sourceRoot, entry.reference.path) }));
  assert.equal(references.length, 4, '性能基线必须有四个原执行引用');
  const records = references.flatMap((ref) => {
    const execution = readReference(ref);
    assert.equal(execution.ok, true, '性能基线原执行失败');
    assert.equal(resolve(execution.sourceRoot), resolve(baselineSource.sourceRoot), '性能基线执行Source漂移');
    assert.equal(execution.executionBinding?.migrationRunId, receipt.migrationRunId, '性能基线执行run漂移');
    assert.equal(execution.executionBinding?.sourceTreeDigest, receipt.previousManifestSnapshot.sourceTreeDigest,
      '性能基线执行资产tree漂移');
    assert.equal(execution.executionBinding?.sourceState?.baseSourceCommit, baselineSource.sourceCommit,
      '性能基线执行commit漂移');
    assert.deepEqual(execution.notExecuted, [], '性能基线存在未执行stage');
    assert.ok(execution.stages?.length > 0, '性能基线原执行为空');
    for (const stage of execution.stages) {
      assert.equal(stage.kind, 'executed', '性能基线不能用复用功能证明');
      assert.equal(stage.state, 'passed', '性能基线原stage未通过');
      assert.equal(stage.exitCode, 0, '性能基线原stage退出失败');
      assert.equal(stage.skipped, false, '性能基线原stage跳过');
      assert.equal(stage.identityStability?.complete, true, '性能基线原stage身份不稳定');
      assert.deepEqual(Object.keys(stage.raw ?? {}).sort(), ['stderr', 'stdout'], '性能基线原stage缺少raw');
      for (const raw of Object.values(stage.raw ?? {})) {
        readReference({ path: contained(dirname(ref.path), raw.path), sha256: raw.sha256 }, false);
      }
      // 只核验原formal记录已有字段，complete=false不提升成完整工具证明或正式复用。
      for (const [path, digest] of Object.entries(stage.identity?.tools?.files ?? {})) {
        assert.equal(fileSha(path), digest, `性能基线已有工具身份漂移：${path}`);
      }
    }
    return execution.stages;
  });
  const names = scope === 'ofstd' ? ['ofstd-aggregate', 'ofstd-bindings', 'ofstd-wave1', 'ofstd-wave2']
    : ['modules-aggregate', 'modules-crypto', 'modules-filesystem', 'modules-logger'];
  assert.deepEqual(records.map((record) => record.name).sort(), names, '性能基线原stage exact-set漂移');
  return records;
}

function assertCurrentResult(scope, current, baseline) {
  if (scope === 'ofstd') assert.deepEqual(current?.bindings, baseline.bindingEvidence,
    '当前OFSTD bindings结果/向量与性能基线不同');
  else assert.deepEqual(current?.profiles, baseline.coverage.profiles,
    '当前modules结果/向量与性能基线不同');
}

function candidateBinding(candidate) {
  return { migrationRunId: candidate.migrationRunId, manifestDigest: candidate.manifestDigest,
    sourceTreeDigest: candidate.sourceTreeDigest, baseSourceCommit: candidate.baseSourceCommit };
}

function readReference(reference, json = true) {
  assert.ok(isAbsolute(reference?.path ?? ''), '性能接受引用必须是绝对路径');
  assert.match(reference.sha256 ?? '', /^[a-f0-9]{64}$/u, '性能接受引用缺少原始SHA256');
  const bytes = regularBytes(reference.path);
  assert.equal(sha(bytes), reference.sha256, `性能接受原始字节漂移：${reference.path}`);
  return json ? JSON.parse(bytes.toString('utf8')) : bytes;
}

function readJson(path) { return JSON.parse(regularBytes(path).toString('utf8')); }
function fileSha(path) { return sha(regularBytes(path)); }
function sha(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function regularBytes(path) {
  for (let current = resolve(path); ; current = dirname(current)) {
    assert.equal(lstatSync(current).isSymbolicLink(), false, `性能接受引用禁止链接：${current}`);
    if (dirname(current) === current) break;
  }
  assert.equal(lstatSync(path).isFile(), true, '性能接受引用必须为普通文件');
  return readFileSync(path);
}
function contained(root, path) {
  assert.equal(isAbsolute(path), false, '性能基线执行引用必须为相对路径');
  const result = resolve(root, path);
  const rel = relative(root, result);
  assert.ok(rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel), '性能基线执行引用越界');
  return result;
}
function git(root, args, options = {}) {
  const result = runTestProcess('git', args, { cwd: root, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, ...options });
  assert.equal(result.status, 0, `性能接受Git查询失败：${args[0]}`);
  return result.stdout;
}
export function gitBlobs(root, commit, paths) {
  assert.ok(Array.isArray(paths) && paths.every((path) => typeof path === 'string' && path && !path.includes('\0')),
    '性能接受Git批读路径无效');
  assert.equal(new Set(paths).size, paths.length, '性能接受Git批读路径重复');
  const hashes = new Map(paths.map((path) => [path, null]));
  if (paths.length === 0) return hashes;
  // tree查询先证明版本有效；缺失路径只在成功的精确查询中记为null。
  const tree = git(root, ['--literal-pathspecs', 'ls-tree', '-r', '--full-tree', '-z', commit, '--', ...paths]);
  const entries = [];
  let offset = 0;
  while (offset < tree.length) {
    const end = tree.indexOf(0, offset);
    assert.ok(end >= offset, '性能接受Git tree记录截断');
    const entry = tree.subarray(offset, end);
    const tab = entry.indexOf(9);
    assert.ok(tab > 0, '性能接受Git tree头无效');
    const header = entry.subarray(0, tab).toString('ascii');
    const match = /^(?:100644|100755|120000) blob ([a-f0-9]{40}|[a-f0-9]{64})$/u.exec(header);
    assert.ok(match && Buffer.from(header, 'ascii').equals(entry.subarray(0, tab)), '性能接受Git tree必须为blob');
    const pathBytes = entry.subarray(tab + 1);
    const path = pathBytes.toString('utf8');
    assert.ok(Buffer.from(path, 'utf8').equals(pathBytes) && hashes.has(path), '性能接受Git tree路径不精确匹配');
    assert.equal(hashes.get(path), null, '性能接受Git tree路径重复');
    hashes.set(path, match[1]);
    entries.push({ path, oid: match[1] });
    offset = end + 1;
  }
  if (entries.length === 0) return hashes;
  // 只按tree中的OID请求原始blob；不启用filters/textconv，不按文件名切分内容。
  const output = git(root, ['cat-file', '--batch', '-Z'], {
    input: Buffer.from(entries.map(({ oid }) => `${oid}\0`).join('')),
    maxBuffer: entries.length * (16 * 1024 * 1024 + 128),
  });
  offset = 0;
  for (const { path, oid } of entries) {
    const end = output.indexOf(0, offset);
    assert.ok(end >= offset, '性能接受Git batch头截断');
    const headerBytes = output.subarray(offset, end);
    const header = headerBytes.toString('ascii');
    const match = /^([a-f0-9]{40}|[a-f0-9]{64}) blob (0|[1-9][0-9]*)$/u.exec(header);
    assert.ok(match && Buffer.from(header, 'ascii').equals(headerBytes), '性能接受Git batch头无效');
    assert.equal(match[1], oid, '性能接受Git batch对象不匹配');
    const size = Number(match[2]);
    assert.ok(Number.isSafeInteger(size) && size <= 16 * 1024 * 1024, '性能接受Git batch大小无效');
    const start = end + 1;
    const bodyEnd = start + size;
    assert.ok(bodyEnd < output.length, '性能接受Git batch内容截断');
    assert.equal(output[bodyEnd], 0, '性能接受Git batch内容分隔无效');
    hashes.set(path, sha(output.subarray(start, bodyEnd)));
    offset = bodyEnd + 1;
  }
  assert.equal(offset, output.length, '性能接受Git batch存在额外字节');
  return hashes;
}
export function gitBlob(root, commit, path) {
  const result = runTestProcess('git', ['show', `${commit}:${path}`], {
    cwd: root, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 });
  if (result.status === 0) return sha(result.stdout);
  assert.equal(git(root, ['ls-tree', '-z', commit, '--', path]).length, 0, '性能接受Git blob读取失败');
  return null;
}
