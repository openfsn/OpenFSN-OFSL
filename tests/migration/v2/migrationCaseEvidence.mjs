// 复用原 CI 原件与 receipt 链；migration semantic case 不由 full CI 阶段名推断。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { captureCiFileIdentities, ciExecutionReference, createCiExecutionRecorder,
  readCiExecutionCoverage, readCiExecutionEvidence, safeCiEvidencePath } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { createCiIdentityCapture, normalizeCiBehaviorEnvironment } from '../../../scripts/ci/ofsl-ci-identity.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNodeBundledNpmCli } from '../../../scripts/lib/node-bundled-npm.mjs';
import { assertCandidateStagePassed, CANDIDATE_DIRTY_STATE_ENV } from '../../../scripts/build/candidate-dirty-state.mjs';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { CASE_ALLOCATION_GRAPH, caseIdsForDevelopmentStage, caseIdsForFinalRerunScope,
  validateCaseAllocationEvidence } from './caseAllocationModel.mjs';
import { normalizeBindingEvidence, normalizeWaveEvidence } from '../../ofstd/v2/ofstd-green-evidence.mjs';
import { createModulesAggregateResult, MODULES_AGGREGATE_GROUPS, parseModulesAggregateTap,
  validateModulesCaseResult } from './modulesReceiptModel.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const owners = [...new Set(Object.values(CASE_ALLOCATION_GRAPH).map((row) => row.developmentOwnerStage))].sort();
const receiptPaths = { contract: 'reports/migrations/v2/contract-receipt.json',
  ofstd: 'reports/migrations/v2/ofstd-receipt.json', modules: 'reports/migrations/v2/modules-receipt.json' };

export function migrationBehaviorContext({ sourceRoot, environment }) {
  return normalizeCiBehaviorEnvironment({ sourceRoot, environment,
    npmCli: resolveNodeBundledNpmCli() });
}

export function migrationCaseBinding({ candidate, sourceRoot, outputRoot }) {
  return { sourceRoot: resolve(sourceRoot), outputRoot: resolve(outputRoot),
    migrationRunId: candidate.migrationRunId, sourceTreeDigest: candidate.sourceTreeDigest,
    candidateId: candidate.candidateId ?? null, mode: candidate.status === 'cutover-applied' ? 'release' : 'development',
    caseAllocationDigest: candidate.receiptCoverageDigestMap.caseAllocation,
    sourceState: { sourceCommit: candidate.sourceCommit ?? null, baseSourceCommit: candidate.baseSourceCommit ?? null,
      dirtyState: candidate.dirtyState ?? null } };
}

export function assertPostCutoverCaseContext({ candidate, layout, sourceRoot, outputRoot }) {
  assert.equal(candidate?.status, 'cutover-applied', 'post-cutover cases必须承接当前cutover-applied manifest');
  assert.equal(candidate.dirtyState?.boundToCommit, true, 'post-cutover cases缺少clean Source身份');
  assert.equal(layout.paths.mode, 'release', 'post-cutover cases必须使用release layout');
  assert.equal(layout.paths.candidateId, candidate.candidateId, 'post-cutover cases candidateId漂移');
  assert.ok(candidate.candidateId, 'post-cutover cases缺少candidateId');
  assert.equal(resolve(layout.paths.sourceRoot), resolve(sourceRoot), 'post-cutover cases SourceRoot漂移');
  assert.equal(resolve(layout.paths.outputBaseRoot), resolve(outputRoot), 'post-cutover cases OutputRoot漂移');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8', shell: false, windowsHide: true });
  assert.equal(head.status, 0, 'post-cutover cases无法读取当前Source commit');
  assert.equal(head.stdout.trim(), candidate.sourceCommit, 'post-cutover cases当前Source commit不匹配');
  const dirty = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'],
    { cwd: sourceRoot, encoding: 'utf8', shell: false, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(dirty.status, 0, 'post-cutover cases无法核对当前Source状态');
  assert.equal(dirty.stdout.trim(), '', 'post-cutover cases当前Source不是clean');
}

export function createPostCutoverCaseResult({ scope, candidate, layout, sourceRoot, outputRoot,
  caseExecutionEvidence, additionalEvidence = null }) {
  const caseIds = Object.keys(caseExecutionEvidence).flatMap(caseIdsForDevelopmentStage).sort();
  assert.deepEqual(caseIds, caseIdsForFinalRerunScope(scope), `${scope} post-cutover case exact-set不完整`);
  return { schemaVersion: 'ofsl-v2-post-cutover-cases-1', status: 'post-cutover-cases-passed', scope,
    currentBinding: { sourceRoot: resolve(sourceRoot), outputRoot: resolve(outputRoot),
      candidateId: candidate.candidateId, mode: layout.paths.mode, migrationRunId: candidate.migrationRunId,
      sourceCommit: candidate.sourceCommit, sourceTreeDigest: candidate.sourceTreeDigest,
      manifestDigest: candidate.manifestDigest },
    caseExecutionEvidence, ...(additionalEvidence ? { additionalEvidence } : {}) };
}

export function migrationCaseTargetDigests(rows, owner) {
  return Object.fromEntries(rows.filter((row) => row.developmentOwnerStage === owner)
    .map((row) => [row.caseId, sha256OfCanonicalJson(row.targetRowIds)]));
}

export function readMigrationOwnerExecution({ owner, reference, candidate, sourceRoot, outputRoot,
  currentStages, knownInputPaths = [], operationSource, operationLayout, evidenceBoundaryRoot = sourceRoot,
  environment = process.env, readbackManifest }) {
  assert.ok(owners.includes(owner), `未知 migration owner：${owner}`);
  const loaded = readCiExecutionEvidence({ sourceRoot, evidencePath: reference?.path, expectedDigest: reference?.sha256 });
  const record = loaded.evidence.stages?.[0];
  if (!currentStages) {
    validateOwnerCommand(owner, record, sourceRoot, operationSource,
      owner.startsWith('ofstd-') ? null : originalRecord(loaded, evidenceBoundaryRoot));
    validateMaterializationRoots(outputRoot, sourceRoot);
    environment = migrationOwnerReadbackEnvironment({ owner, candidate, readbackManifest,
      operationLayout, sourceRoot, outputRoot, environment });
    if (operationLayout && candidate.status === 'cutover-applied') assert.deepEqual(operationLayout,
      { mode: 'release', candidateId: candidate.candidateId }, `${owner} 当前release执行布局漂移`);
    const layout = resolveOfslOutputLayoutBinding({ sourceRoot, environment, args: operationLayout ? ['--output-root', outputRoot,
      '--mode', operationLayout.mode, ...(operationLayout.candidateId ? ['--candidate-id', operationLayout.candidateId] : [])]
      : record.args.slice(1) });
    assert.equal(resolve(layout.paths.outputBaseRoot), resolve(outputRoot), `${owner}原执行OutputRoot漂移`);
    const behavior = migrationBehaviorContext({ sourceRoot, environment: createOfslOutputLayoutEnvironment(layout, environment) });
    const capture = createCiIdentityCapture({ sourceRoot, profile: loaded.evidence.profile,
      stages: [record], environment: behavior.environment, layout });
    const identity = capture.captureIdentity(record);
    if (knownInputPaths.length) Object.assign(identity.inputs.files,
      captureCiFileIdentities({ root: sourceRoot, paths: knownInputPaths }));
    currentStages = [{ name: record.name, command: record.command, args: record.args,
      cwd: record.cwd, identity }];
  }
  const requiredCases = caseIdsForDevelopmentStage(owner);
  const coverage = readCiExecutionCoverage({ sourceRoot, reference, requiredStages: [owner], requiredCases,
    currentStages, expectedBinding: migrationCaseBinding({ candidate, sourceRoot, outputRoot }), evidenceBoundaryRoot });
  assert.deepEqual(coverage.optionalSkippedStages, [], `${owner} 存在跳过，不能签发完整receipt`);
  assert.equal(coverage.executionComplete, true,
    `${owner} 执行不完整：${coverage.executionIncompleteReasons?.join('；')}`);
  assert.equal(record.state, 'passed', `${owner} 执行未完整通过`);
  assert.equal(record.skipped, false, `${owner} 存在跳过`);
  // fresh 实跑与可复用依赖闭包分开；未知依赖不伪装为完整，也不抹去真实实跑。
  for (const field of ['inputs', 'dependencies', 'tools', 'config', 'environment', 'outputs']) {
    assert.ok(record.identity?.[field], `${owner} 缺少实际 ${field} 身份`);
  }
  assert.match(record.identity.environment.digest ?? '', /^[a-f0-9]{64}$/u, `${owner} 缺少环境事实`);
  validateCurrentRecordedFiles(record, sourceRoot);
  if (coverage.verifiedReusedStages.length > 0) {
    assert.equal(coverage.reuseMetadataComplete, true, `${owner} 复用缺少完整依赖身份`);
    assert.equal(coverage.partial, false, `${owner} 复用为partial`);
  }
  return { ...coverage, mode: owner === 'contract' ? 'readback'
    : coverage.verifiedReusedStages.length > 0 ? 'verified-reused' : 'executed',
  executionComplete: true, reuseMetadataComplete: coverage.reuseMetadataComplete };
}

function migrationOwnerReadbackEnvironment({ owner, candidate, readbackManifest, operationLayout,
  sourceRoot, outputRoot, environment }) {
  if (!readbackManifest || !Object.hasOwn(environment, CANDIDATE_DIRTY_STATE_ENV)) return environment;
  assert.equal(owner, 'contract', '只有contract早期原件可恢复development读回环境');
  assert.ok(caseIdsForDevelopmentStage(owner).every((id) => CASE_ALLOCATION_GRAPH[id].finalPolicy === 'readback'),
    'migration原件未声明readback策略');
  assert.deepEqual(operationLayout, { mode: 'development', candidateId: null }, 'contract早期操作布局漂移');
  assert.notEqual(candidate.status, 'cutover-applied', 'contract早期原件不能替换当前release执行');
  assert.equal(candidate.candidateId ?? null, null, 'contract早期原件不能绑定release候选');
  assert.equal(readbackManifest.status, 'cutover-applied', 'contract读回必须承接当前cutover-applied manifest');
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot, environment, args: ['--output-root', outputRoot,
    '--mode', 'release', '--candidate-id', readbackManifest.candidateId] });
  const state = assertCandidateStagePassed({ rootDir: sourceRoot, stageName: 'ci', layout, environment,
    expectedCandidateId: readbackManifest.candidateId });
  assert.equal(state.sourceCommit, readbackManifest.sourceCommit, 'contract读回当前manifest source commit漂移');
  const original = { ...environment };
  delete original[CANDIDATE_DIRTY_STATE_ENV];
  // 仅在当前release owner验真后，恢复graph保留的早期development操作布局。
  return createOfslOutputLayoutEnvironment({ sourceRoot: resolve(sourceRoot), outputBaseRoot: resolve(outputRoot),
    ...operationLayout }, original);
}

function expectedOperationSource(owner) {
  return { module: owner === 'contract' ? 'tests/migration/v2/candidateMaterializer.mjs'
    : 'tests/modules/v2/run-modules-green.mjs',
  symbol: owner === 'contract' ? 'materializeContractReceipt'
    : owner === 'modules-aggregate' ? 'runModulesAggregate' : 'runMatrix',
  owner, caseIds: caseIdsForDevelopmentStage(owner) };
}

function validateOwnerCommand(owner, record, sourceRoot, operationSource, executed) {
  assert.equal(record?.name, owner, `${owner} 原命令owner不匹配`);
  assert.equal(record.command, process.execPath, `${owner} 原命令不匹配当前node`);
  if (owner.startsWith('ofstd-')) {
    assert.equal(resolve(sourceRoot, record.args?.[0] ?? ''), resolve(sourceRoot, 'tests/ofstd/v2/run-ofstd-wave.mjs'),
      `${owner} 非原owner入口`);
    assert.ok(record.args.includes(`--stage=${owner}`), `${owner} stage参数缺失`);
  } else {
    assert.deepEqual(operationSource, expectedOperationSource(owner), `${owner} 同进程原owner操作身份不符`);
    const originalRaw = executed.record.raw.stdout;
    const raw = readFileSync(safeCiEvidencePath(executed.evidenceRoot, originalRaw.path));
    assert.equal(raw.length, originalRaw.bytes, `${owner} 原raw字节长度漂移`);
    assert.equal(sha(raw), originalRaw.sha256, `${owner} 原raw字节摘要漂移`);
    const summary = JSON.parse(raw.toString('utf8'));
    assert.equal(summary.owner, owner, `${owner} 原raw owner不匹配`);
    assert.deepEqual(summary.operationSource, operationSource, `${owner} 原raw操作身份不符`);
    const invocation = summary.processInvocation;
    assert.ok(invocation && Array.isArray(invocation.execArgv) && Array.isArray(invocation.argv)
      && invocation.argv.length > 0 && [...invocation.execArgv, ...invocation.argv].every((arg) => typeof arg === 'string'),
    `${owner} 缺真实process调用身份`);
    assert.equal(invocation.execPath, record.command, `${owner} 实际Node调用命令漂移`);
    assert.equal(invocation.argv[0], record.command, `${owner} 实际Node调用argv入口漂移`);
    assert.equal(invocation.cwd, record.cwd, `${owner} 实际Node调用cwd漂移`);
    assert.ok(record.args?.length > 0, `${owner} 缺真实process调用参数`);
    assert.deepEqual(record.args, [...invocation.execArgv, ...invocation.argv.slice(1)],
      `${owner} 实际Node调用参数或入口漂移`);
  }
}

function validateCurrentRecordedFiles(record, sourceRoot) {
  for (const field of ['inputs', 'config']) {
    const files = record.identity[field].files;
    assert.ok(files && typeof files === 'object', `${record.name} ${field} 缺少实际文件集合`);
    assert.deepEqual(captureCiFileIdentities({ root: sourceRoot, paths: Object.keys(files) }), files,
      `${record.name} 当前 ${field} 字节漂移`);
  }
  assert.equal(record.command, process.execPath, `${record.name} 非当前原node命令`);
  for (const [file, digest] of Object.entries(record.identity.tools.files ?? {})) {
    assert.equal(sha(readFileSync(file)), digest, `${record.name} 工具身份漂移：${file}`);
  }
  const outputs = record.identity.outputs;
  assert.ok(outputs.files && typeof outputs.files === 'object', `${record.name} 缺少实际产物事实`);
  assert.deepEqual(captureCiFileIdentities({ root: outputs.root, paths: Object.keys(outputs.files) }), outputs.files,
    `${record.name} 当前产物字节漂移`);
}

export function recordMigrationOwnerOperation({ owner, candidate, caseRows, sourceRoot, outputRoot,
  stage, environment = process.env, layout, operation, evidenceParent, knownInputPaths = [],
  nestedExecutionReferences = () => [] }) {
  const operationSource = expectedOperationSource(owner);
  const operationLayout = { mode: layout.paths.mode, candidateId: layout.paths.candidateId ?? null };
  // eval代码和Node选项属于execArgv；同一次采集同时绑定原stage与其raw。
  const processInvocation = { execPath: process.execPath, execArgv: [...process.execArgv],
    argv: [...process.argv], cwd: process.cwd() };
  stage = { name: owner, command: processInvocation.execPath,
    args: [...processInvocation.execArgv, ...processInvocation.argv.slice(1)], cwd: processInvocation.cwd };
  knownInputPaths = [...new Set([...knownInputPaths, operationSource.module])].sort();
  const originalEnvironment = process.env;
  const processEnvironmentDigest = sha256OfCanonicalJson(originalEnvironment);
  const behavior = migrationBehaviorContext({ sourceRoot, environment });
  environment = behavior.environment;
  const capture = createCiIdentityCapture({ sourceRoot, profile: owner, stages: [stage], environment, layout });
  const captureIdentity = (...args) => {
    const identity = capture.captureIdentity(...args);
    Object.assign(identity.inputs.files, captureCiFileIdentities({ root: sourceRoot, paths: knownInputPaths }));
    return identity;
  };
  let result;
  const caseTargetDigests = migrationCaseTargetDigests(caseRows, owner);
  assert.deepEqual(Object.keys(caseTargetDigests).sort(), caseIdsForDevelopmentStage(owner));
  const recorder = createCiExecutionRecorder({ sourceRoot, profile: owner, requiredStages: [owner],
    evidenceParent: evidenceParent ?? resolve(outputRoot, 'temp/migration/v2-cases'), ...capture, captureIdentity,
    executionBinding: migrationCaseBinding({ candidate, sourceRoot, outputRoot }), replayOutput: false,
    wrapperBinding: behavior.wrapperBinding,
    captureCases: (_stage, status) => caseIdsForDevelopmentStage(owner).map((id) => ({ id,
      state: status.status === 0 ? 'passed' : 'failed' })) });
  recorder.onStageStart(stage);
  const startedAt = Date.now();
  try {
    process.env = { ...environment };
    result = operation();
    writeSync(recorder.stdio[1], `${JSON.stringify({ schemaVersion: 'ofsl-v2-migration-owner-result-1',
      owner, operationSource, operationLayout, processInvocation,
      processEnvironmentDigest, effectiveEnvironmentDigest: sha256OfCanonicalJson(process.env),
      caseTargetDigests, knownInputPaths, nestedExecutions: nestedExecutionReferences(), result })}\n`);
    recorder.onStageEnd({ ...stage, status: 0, elapsedMs: Date.now() - startedAt });
    const completed = recorder.finish({ ok: true, elapsedMs: Date.now() - startedAt });
    return { result, evidence: { reference: ciExecutionReference({ sourceRoot, evidencePath: completed.evidencePath }),
      caseTargetDigests, knownInputPathCount: knownInputPaths.length,
      knownInputPathsDigest: sha256OfCanonicalJson(knownInputPaths),
      operationSource, operationLayout, resultDigest: sha256OfCanonicalJson(result) } };
  } catch (error) {
    writeSync(recorder.stdio[2], `${error.stack ?? error.message}\n`);
    recorder.onStageEnd({ ...stage, status: 1, elapsedMs: Date.now() - startedAt });
    recorder.finish({ ok: false, elapsedMs: Date.now() - startedAt });
    throw error;
  } finally {
    process.env = originalEnvironment;
  }
}

export function readMigrationCaseCoverage({ manifest, buildReport, sourceRoot, outputRoot = sourceRoot,
  evidenceBoundaryRoot = sourceRoot, environment = process.env }) {
  const index = readJson(outputRoot, 'reports/migrations/v2/case-allocation.json');
  const rows = index.parts.flatMap((part) => {
    const bytes = readFileSync(safeCiEvidencePath(outputRoot, part.path));
    assert.equal(bytes.length, part.sizeBytes, 'case allocation shard 原字节长度漂移');
    assert.equal(sha(bytes), part.sha256, 'case allocation shard 原字节摘要漂移');
    const values = bytes.toString('utf8').split('\n').filter(Boolean).map(JSON.parse);
    assert.equal(values.length, part.rowCount, 'case allocation shard 行数漂移');
    return values;
  });
  validateCaseAllocationEvidence({ index, rows });
  assert.equal(index.caseAllocationDigest, manifest.receiptCoverageDigestMap.caseAllocation,
    'migration case allocation 未绑定当前candidate');
  const receipts = Object.fromEntries(Object.entries(receiptPaths).map(([scope, path]) => {
    const value = readJson(outputRoot, path);
    const { receiptDigest, ...body } = value;
    assert.equal(receiptDigest, sha256OfCanonicalJson(body), `${scope} receipt摘要漂移`);
    assert.equal(value.migrationRunId, manifest.migrationRunId, `${scope} migrationRunId漂移`);
    assert.equal(value.coverageDigest, manifest.receiptCoverageDigestMap[scope], `${scope} coverage未绑定当前candidate`);
    assert.equal(value.coverageDigest, sha256OfCanonicalJson(value.coverage), `${scope} coverage摘要漂移`);
    const key = scope === 'modules' ? 'moduleReceipt' : `${scope}Receipt`;
    assert.equal(manifest.receipts[key]?.receiptDigest, receiptDigest, `${scope} 原receipt未绑定当前candidate`);
    return [scope, value];
  }));
  assert.equal(receipts.modules.ofstdReceipt.receiptDigest, receipts.ofstd.receiptDigest, 'modules→OFSTD 原链漂移');
  assert.equal(receipts.ofstd.contractReceipt.receiptDigest, receipts.contract.receiptDigest, 'OFSTD→contract 原链漂移');
  const postCutover = readPostCutoverCaseEvidence({ manifest, buildReport, sourceRoot, outputRoot });
  const binding = postCutover.ofstd.additionalEvidence?.bindings;
  assert.ok(binding?.reference, 'post-cutover OFSTD缺少当前双轨bindings原件');
  readNestedExecution({ reference: binding.reference, candidate: manifest, sourceRoot, outputRoot, evidenceBoundaryRoot, environment });
  const bindingLoaded = readCiExecutionEvidence({ sourceRoot, evidencePath: binding.reference.path,
    expectedDigest: binding.reference.sha256 });
  const bindingRecord = bindingLoaded.evidence.stages[0];
  assert.equal(resolve(sourceRoot, bindingRecord.args[0]), resolve(sourceRoot, 'tests/ofstd/v2/run-ofstd-bindings.mjs'),
    'post-cutover bindings并非原双轨owner入口');
  const bindingRaw = JSON.parse(readFileSync(safeCiEvidencePath(bindingLoaded.evidenceRoot,
    bindingRecord.raw.stdout.path), 'utf8'));
  assert.deepEqual(normalizeBindingEvidence(bindingRaw), binding.result, 'post-cutover bindings结果未绑定原raw');
  const results = [];
  for (const owner of owners) {
    const scope = CASE_ALLOCATION_GRAPH[caseIdsForDevelopmentStage(owner)[0]].receiptScope;
    const receipt = receipts[scope];
    const isRerun = CASE_ALLOCATION_GRAPH[caseIdsForDevelopmentStage(owner)[0]].finalPolicy === 'rerun';
    const evidence = isRerun ? postCutover[scope].caseExecutionEvidence[owner] : receipt.caseExecutionEvidence?.[owner];
    assert.ok(evidence?.reference, `15 case缺少 ${owner} 原执行接口，禁止FINAL_GREEN`);
    const expectedTargets = migrationCaseTargetDigests(rows, owner);
    assert.deepEqual(evidence.caseTargetDigests, expectedTargets, `${owner} case target exact-set漂移`);
    const loaded = readCiExecutionEvidence({ sourceRoot, evidencePath: evidence.reference.path,
      expectedDigest: evidence.reference.sha256 });
    const executed = originalRecord(loaded, evidenceBoundaryRoot);
    const stdout = readFileSync(safeCiEvidencePath(executed.evidenceRoot, executed.record.raw.stdout.path), 'utf8');
    const summary = JSON.parse(stdout);
    const knownInputPaths = owner.startsWith('ofstd-') ? [] : summary.knownInputPaths;
    if (!owner.startsWith('ofstd-')) {
      assert.ok(Array.isArray(knownInputPaths), `${owner} 原raw缺少实际已知输入路径`);
      assert.equal(knownInputPaths.length, evidence.knownInputPathCount, `${owner} 已知输入数量漂移`);
      assert.equal(sha256OfCanonicalJson(knownInputPaths), evidence.knownInputPathsDigest, `${owner} 已知输入摘要漂移`);
    }
    const coverage = readMigrationOwnerExecution({ owner, reference: evidence.reference,
      candidate: isRerun ? manifest : receipt.previousManifestSnapshot, sourceRoot, outputRoot, evidenceBoundaryRoot,
      knownInputPaths, operationSource: evidence.operationSource, operationLayout: evidence.operationLayout,
      environment, ...(!isRerun ? { readbackManifest: manifest } : {}) });
    if (isRerun) assert.equal(coverage.mode, 'executed', `${owner} 当前post-cutover初版必须fresh执行`);
    validateOwnerResult({ owner, stdout, evidence, expectedTargets, sourceRoot, receipt: isRerun ? null : receipt,
      targetCounts: Object.fromEntries(rows.filter((row) => row.developmentOwnerStage === owner)
        .map((row) => [row.caseId, row.targetRowIds.length])) });
    const nested = owner.startsWith('ofstd-') ? summary.handlers.flatMap((handler) => handler.steps
      .map((step) => step.executionReference)) : summary.nestedExecutions;
    if (owner !== 'contract') {
      assert.ok(Array.isArray(nested) && nested.length > 0, `${owner} 缺少实际子执行原件`);
      assert.equal(new Set(nested.map((ref) => ref?.path)).size, nested.length, `${owner} 子执行原件重复或缺失`);
      if (owner === 'modules-aggregate') readModulesAggregateExecutions({ references: nested,
        result: summary.result, candidate: manifest, sourceRoot, outputRoot, evidenceBoundaryRoot, environment });
      else for (const reference of nested) readNestedExecution({ reference, candidate: manifest,
        sourceRoot, outputRoot, evidenceBoundaryRoot, environment });
    }
    for (const id of coverage.cases) results.push({ caseId: id, developmentOwnerStage: owner,
      finalPolicy: CASE_ALLOCATION_GRAPH[id].finalPolicy, mode: coverage.mode,
      targetRowIdsDigest: expectedTargets[id], reference: evidence.reference,
      executionComplete: true, reuseMetadataComplete: coverage.reuseMetadataComplete });
  }
  results.sort((left, right) => left.caseId < right.caseId ? -1 : left.caseId > right.caseId ? 1 : 0);
  assert.deepEqual(results.map((row) => row.caseId), Object.keys(CASE_ALLOCATION_GRAPH).sort(),
    '15 case exact-set不完整或重复');
  return { schemaVersion: 'ofsl-v2-migration-case-coverage-1', caseCount: results.length,
    caseAllocationDigest: index.caseAllocationDigest,
    currentBinding: { sourceRoot: resolve(sourceRoot), outputRoot: resolve(outputRoot),
      candidateId: manifest.candidateId, sourceCommit: manifest.sourceCommit,
      sourceTreeDigest: manifest.sourceTreeDigest, migrationRunId: manifest.migrationRunId }, cases: results };
}

function readPostCutoverCaseEvidence({ manifest, buildReport, sourceRoot, outputRoot }) {
  const reference = buildReport?.stages?.find((stage) => stage.name === 'ci')?.ciExecution?.reference;
  assert.ok(reference, '15 case缺少当前post-cutover CI原件引用');
  const loaded = readCiExecutionEvidence({ sourceRoot, evidencePath: reference.path, expectedDigest: reference.sha256 });
  assert.deepEqual(loaded.evidence.executionBinding, { sourceRoot: resolve(sourceRoot), outputRoot: resolve(outputRoot),
    candidateId: manifest.candidateId, mode: 'release' }, 'post-cutover CI当前candidate/root绑定漂移');
  return Object.fromEntries(['ofstd', 'modules'].map((scope) => {
    const name = `test:migration-${scope}-post-cutover`;
    const records = loaded.evidence.stages.filter((record) => record.name === name);
    assert.equal(records.length, 1, `15 case缺少唯一当前${name}原执行`);
    const record = records[0];
    assert.equal(record.kind, 'executed', `${name}必须fresh执行`);
    assert.equal(record.state, 'passed', `${name}未完整通过`);
    assert.equal(record.exitCode, 0, `${name}退出非零`);
    assert.equal(record.skipped, false, `${name}存在skip`);
    const text = Object.fromEntries(['stdout', 'stderr'].map((stream) => {
      const raw = record.raw[stream];
      const bytes = readFileSync(safeCiEvidencePath(loaded.evidenceRoot, raw.path));
      assert.equal(bytes.length, raw.bytes, `${name} raw长度漂移`);
      assert.equal(sha(bytes), raw.sha256, `${name} raw摘要漂移`);
      return [stream, bytes.toString('utf8')];
    }));
    const value = JSON.parse(text.stdout);
    assert.equal(value.schemaVersion, 'ofsl-v2-post-cutover-cases-1', `${name} schema漂移`);
    assert.equal(value.status, 'post-cutover-cases-passed', `${name}状态非完整通过`);
    assert.equal(value.scope, scope, `${name}scope漂移`);
    assert.deepEqual(value.currentBinding, { sourceRoot: resolve(sourceRoot), outputRoot: resolve(outputRoot),
      candidateId: manifest.candidateId, mode: 'release', migrationRunId: manifest.migrationRunId,
      sourceCommit: manifest.sourceCommit, sourceTreeDigest: manifest.sourceTreeDigest,
      manifestDigest: manifest.manifestDigest }, `${name}当前Source/candidate/root身份漂移`);
    const ids = Object.keys(value.caseExecutionEvidence ?? {}).flatMap(caseIdsForDevelopmentStage).sort();
    assert.deepEqual(ids, caseIdsForFinalRerunScope(scope), `${name}case exact-set不完整`);
    return [scope, value];
  }));
}

export function readModulesAggregateExecutions({ references, result, candidate, sourceRoot, outputRoot,
  evidenceBoundaryRoot = sourceRoot, environment = process.env }) {
  assert.equal(references?.length, MODULES_AGGREGATE_GROUPS.length, 'modules aggregate 子执行分组 exact-set 不完整');
  assert.equal(new Set(references.map((reference) => reference?.path)).size, references.length,
    'modules aggregate 子执行原件重复或缺失');
  const summaries = Object.fromEntries(MODULES_AGGREGATE_GROUPS.map((group, index) => {
    const reference = references[index];
    const loaded = readCiExecutionEvidence({ sourceRoot, evidencePath: reference?.path, expectedDigest: reference?.sha256 });
    assert.equal(loaded.evidence.profile, 'modules-green', 'modules aggregate 子执行 profile 漂移');
    assert.equal(loaded.evidence.stages?.length, 1, 'modules aggregate 子执行 stage 集合漂移');
    const record = loaded.evidence.stages[0];
    assert.equal(record.name, `modules-${group.label}`, 'modules aggregate 子执行分组或顺序漂移');
    assert.deepEqual(record.args, group.args, 'modules aggregate 原完整文件参数漂移或包含过滤');
    assert.equal(record.kind, 'executed', 'modules aggregate 必须绑定完整原执行');
    readNestedExecution({ reference, candidate, sourceRoot, outputRoot, evidenceBoundaryRoot, environment });
    const stdout = readFileSync(safeCiEvidencePath(loaded.evidenceRoot, record.raw.stdout.path), 'utf8');
    return [group.label, parseModulesAggregateTap(stdout)];
  }));
  const actual = createModulesAggregateResult(summaries);
  validateModulesCaseResult('modules-aggregate', result);
  for (const [key, value] of Object.entries(actual)) assert.deepEqual(result[key], value,
    `modules aggregate ${key} 与完整原 TAP 执行不一致`);
  return actual;
}

function readNestedExecution({ reference, candidate, sourceRoot, outputRoot, evidenceBoundaryRoot, environment }) {
  const loaded = readCiExecutionEvidence({ sourceRoot, evidencePath: reference?.path, expectedDigest: reference?.sha256 });
  assert.equal(loaded.evidence.stages?.length, 1, 'migration 子执行stage集合漂移');
  const record = loaded.evidence.stages[0];
  assert.equal(record.command, process.execPath, 'migration 子执行不是原Node入口');
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot, environment, args: ['--output-root', outputRoot,
    '--mode', candidate.status === 'cutover-applied' ? 'release' : 'development',
    ...(candidate.candidateId ? ['--candidate-id', candidate.candidateId] : [])] });
  validateMaterializationRoots(layout.paths.outputBaseRoot, sourceRoot);
  const behavior = migrationBehaviorContext({ sourceRoot, environment: createOfslOutputLayoutEnvironment(layout, environment) });
  const capture = createCiIdentityCapture({ sourceRoot, profile: loaded.evidence.profile, stages: [record],
    environment: behavior.environment, layout });
  const coverage = readCiExecutionCoverage({ sourceRoot, reference, requiredStages: [record.name], requiredCases: [],
    currentStages: [{ ...record, identity: capture.captureIdentity(record) }],
    expectedBinding: migrationCaseBinding({ candidate, sourceRoot, outputRoot }), evidenceBoundaryRoot });
  assert.equal(coverage.executionComplete, true, `migration 子执行不完整：${record.name}`);
  assert.deepEqual(coverage.optionalSkippedStages, [], 'migration 子执行存在skip');
  validateCurrentRecordedFiles(record, sourceRoot);
  return coverage;
}

function originalRecord(loaded, evidenceBoundaryRoot) {
  const record = loaded.evidence.stages[0];
  if (record.kind === 'executed') return { record, evidenceRoot: loaded.evidenceRoot };
  const original = readCiExecutionEvidence({ sourceRoot: evidenceBoundaryRoot,
    evidencePath: record.reusedFrom?.executionPath, expectedDigest: record.reusedFrom?.executionSha256 });
  const originalStage = original.evidence.stages.find((stage) => stage.name === record.name);
  assert.equal(originalStage?.kind, 'executed', 'migration case 只复用原真实执行，不接续摘要链');
  return { record: originalStage, evidenceRoot: original.evidenceRoot };
}

function validateOwnerResult({ owner, stdout, evidence, expectedTargets, sourceRoot, receipt, targetCounts }) {
  if (owner.startsWith('ofstd-')) {
    const summary = JSON.parse(stdout);
    assert.deepEqual(summary.allocation?.targetRowIdDigests, expectedTargets, `${owner} 原raw target身份漂移`);
    assert.deepEqual(summary.allocation?.targetRowCounts, targetCounts, `${owner} 原raw target行数漂移`);
    assert.deepEqual(summary.handlers?.map((handler) => handler.caseId).sort(), Object.keys(expectedTargets).sort(),
      `${owner} 原raw handler case集合不完整`);
    assert.ok(summary.handlers.every((handler) => Array.isArray(handler.steps) && handler.steps.length > 0),
      `${owner} 原raw缺少实际子步骤`);
    const normalized = normalizeWaveEvidence(summary);
    const stored = receipt ? owner === 'ofstd-aggregate' ? receipt.aggregateEvidence
      : receipt.subReceipts[owner === 'ofstd-wave1' ? 'wave1' : 'wave2'] : evidence;
    assert.equal(normalized.resultDigest, stored.resultDigest, `${owner} receipt与原raw结果漂移`);
  } else {
    const raw = JSON.parse(stdout);
    assert.equal(raw.schemaVersion, 'ofsl-v2-migration-owner-result-1', `${owner} 原raw schema漂移`);
    assert.equal(raw.owner, owner, `${owner} 原raw owner漂移`);
    assert.deepEqual(raw.operationSource, expectedOperationSource(owner), `${owner} 原raw操作身份漂移`);
    assert.deepEqual(raw.operationSource, evidence.operationSource, `${owner} receipt操作身份未绑定原raw`);
    assert.deepEqual(raw.operationLayout, evidence.operationLayout, `${owner} receipt布局未绑定原raw`);
    assert.match(raw.processEnvironmentDigest ?? '', /^[a-f0-9]{64}$/u, `${owner} 缺真实进程环境事实`);
    assert.deepEqual(raw.caseTargetDigests, expectedTargets, `${owner} 原raw target身份漂移`);
    assert.equal(sha256OfCanonicalJson(raw.result), evidence.resultDigest, `${owner} 原raw result漂移`);
    if (owner === 'contract') {
      assert.deepEqual(raw.result.caseResults?.map((row) => row.caseId), caseIdsForDevelopmentStage(owner),
        'contract 原raw readback case集合漂移');
      for (const row of raw.result.caseResults) {
        assert.equal(row.state, 'passed', `${row.caseId} 原raw未通过`);
        assert.equal(row.finalPolicy, 'readback', `${row.caseId} readback策略漂移`);
        assert.equal(row.targetRowCount, targetCounts[row.caseId], `${row.caseId} readback行数漂移`);
        assert.match(row.actualRowsDigest ?? '', /^[a-f0-9]{64}$/u, `${row.caseId} 缺readback实际行身份`);
      }
      assert.equal(raw.result.readbackDigest, receipt.coverage.readbackDigest, 'contract 原raw readback未绑定receipt');
    } else validateModulesCaseResult(owner, raw.result, { sourceRoot });
    const stored = receipt && owner !== 'contract' ? owner === 'modules-aggregate' ? receipt.coverage.aggregate
      : receipt.coverage.profiles.find((row) => row.profile === owner.slice(8)) : null;
    if (stored) assert.equal(stored.resultDigest, evidence.resultDigest, `${owner} receipt结果未绑定原raw`);
  }
}

function readJson(root, path) {
  return JSON.parse(readFileSync(safeCiEvidencePath(root, path), 'utf8'));
}
