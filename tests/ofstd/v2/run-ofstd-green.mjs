import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sha256OfCanonicalJson, sortKeysDeep } from '../../../scripts/release/lib/release-utils.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { createCiIdentityCapture } from '../../../scripts/ci/ofsl-ci-identity.mjs';
import { createCiExecutionRecorder } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { assertPostCutoverCaseContext, createPostCutoverCaseResult, migrationBehaviorContext,
  migrationCaseBinding, migrationCaseTargetDigests } from '../../migration/v2/migrationCaseEvidence.mjs';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';
import {
  createOfstdReceipt,
  OFSTD_RECEIPT_PATH,
  transitionCandidateToOfstdGreen,
  validateOfstdTransition,
} from '../../migration/v2/ofstdReceiptModel.mjs';
import {
  CONTRACT_RECEIPT_PATH,
  validateContractTransition,
} from '../../migration/v2/contractReceiptModel.mjs';
import { CANDIDATE_MANIFEST_PATH } from '../../migration/v2/contractReceiptTransition.mjs';
import { normalizeBindingEvidence, normalizeWaveEvidence } from './ofstd-green-evidence.mjs';
import { assertOfstdUnifiedGateBudget } from './ofstd-gate-performance.mjs';
import { createLocalPerformanceEvidence, verifyLocalPerformanceAuthorization } from '../../migration/v2/localPerformanceAcceptance.mjs';
import {
  buildOfstdStageInputDigests,
  cachedStageEvidence,
  OFSTD_STAGES,
  readOfstdStageCache,
  writeOfstdStageCache,
} from './ofstd-stage-cache.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const commands = Object.freeze([
  ['wave1', 'tests/ofstd/v2/run-ofstd-wave.mjs', ['--stage=ofstd-wave1'], 900_000],
  ['wave2', 'tests/ofstd/v2/run-ofstd-wave.mjs', ['--stage=ofstd-wave2'], 900_000],
  ['aggregate', 'tests/ofstd/v2/run-ofstd-wave.mjs', ['--stage=ofstd-aggregate'], 300_000],
  ['bindings', 'tests/ofstd/v2/run-ofstd-bindings.mjs', [], 2_400_000],
]);

if (isMain(import.meta.url)) {
  let outputRoot = null;
  try {
    const options = parseOfstdGreenArgs(process.argv.slice(2));
    validateMaterializationRoots(options.outputRoot, repoRoot);
    outputRoot = options.outputRoot;
    const result = options.preparePrecommitRebuild
      ? prepareOfstdPrecommitRebuild({ root: outputRoot })
      : runOfstdGreen({ root: outputRoot, outputLayout: options.outputLayout, postCutoverCases: options.postCutoverCases });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
    if (outputRoot !== null) {
      const failure = { schemaVersion: 'ofsl-ofstd-green-failure-v1', status: 'red', message };
      const path = resolve(outputRoot, 'temp/ofstd/v2-green/ofstd-green-failure.json');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, canonicalText(failure), 'utf8');
      console.error(`OFSTD_GREEN failure receipt: ${path}`);
    }
  }
}

export function parseOfstdGreenArgs(args) {
  let preparePrecommitRebuild = false;
  let postCutoverCases = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--post-cutover-cases') {
      assert.equal(postCutoverCases, false, '重复指定--post-cutover-cases');
      postCutoverCases = true;
      continue;
    }
    if (argument === '--prepare-precommit-rebuild') {
      assert.equal(preparePrecommitRebuild, false, '重复指定 --prepare-precommit-rebuild');
      preparePrecommitRebuild = true;
      continue;
    }
    if (['--output-root', '--mode', '--candidate-id'].includes(argument)) {
      assert.ok(args[index + 1] && !args[index + 1].startsWith('--'), `${argument} 必须带值`);
      index += 1;
      continue;
    }
    if (['--output-root=', '--mode=', '--candidate-id='].some((prefix) => argument.startsWith(prefix))) {
      assert.ok(argument.slice(argument.indexOf('=') + 1), `${argument.slice(0, argument.indexOf('='))} 必须带值`);
      continue;
    }
    assert.fail(`未知参数：${argument}`);
  }
  const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot, args });
  assert.ok(!postCutoverCases || !preparePrecommitRebuild, 'post-cutover cases与受控重建互斥');
  return {
    outputRoot: outputLayout.paths.outputBaseRoot,
    outputLayout,
    preparePrecommitRebuild,
    postCutoverCases,
  };
}

function prepareOfstdPrecommitRebuild({ root = repoRoot } = {}) {
  const candidate = readJson(CANDIDATE_MANIFEST_PATH, root);
  const receipt = readJson(OFSTD_RECEIPT_PATH, root);
  const contractReceipt = readJson(CONTRACT_RECEIPT_PATH, root);
  validateOfstdTransition({ candidate, receipt, contractReceipt, root, sourceRoot: repoRoot });
  const predecessor = receipt.previousManifestSnapshot;
  assert.equal(predecessor.status, 'contract-green', 'OFSTD precommit predecessor 必须为 contract-green');
  assert.equal(predecessor.manifestRevision, 2, 'OFSTD precommit predecessor 必须为 r2');
  for (const [label, value] of [
    ['current sourceCommit', candidate.sourceCommit],
    ['current candidateId', candidate.candidateId],
    ['r2 sourceCommit', predecessor.sourceCommit],
    ['r2 candidateId', predecessor.candidateId],
  ]) assert.equal(value, null, `${label} 非 null，拒绝本地受控回退`);

  const manifestPath = resolve(root, CANDIDATE_MANIFEST_PATH);
  const receiptPath = resolve(root, OFSTD_RECEIPT_PATH);
  const pendingManifestPath = `${manifestPath}.ofstd-precommit-rebuild`;
  const parkedReceiptPath = `${receiptPath}.precommit-rebuild`;
  for (const path of [manifestPath, receiptPath, pendingManifestPath, parkedReceiptPath]) assertContained(path, root);
  assert.equal(existsSync(pendingManifestPath), false, '遗留 OFSTD precommit manifest 文件');
  assert.equal(existsSync(parkedReceiptPath), false, '遗留 OFSTD precommit receipt 文件');
  writeFileSync(pendingManifestPath, canonicalText(predecessor), 'utf8');
  try {
    renameSync(receiptPath, parkedReceiptPath);
    renameSync(pendingManifestPath, manifestPath);
    unlinkSync(parkedReceiptPath);
  } catch (error) {
    if (existsSync(pendingManifestPath)) unlinkSync(pendingManifestPath);
    if (!existsSync(receiptPath) && existsSync(parkedReceiptPath)) renameSync(parkedReceiptPath, receiptPath);
    throw error;
  }
  return {
    status: predecessor.status,
    manifestRevision: predecessor.manifestRevision,
    restoredManifestDigest: predecessor.manifestDigest,
    replacedReceiptDigest: receipt.receiptDigest,
  };
}

export function runOfstdGreen({ root = repoRoot, outputLayout: suppliedLayout = null, postCutoverCases = false } = {}) {
  const outputLayout = suppliedLayout ?? resolveRunnerLayout({
    sourceRoot: repoRoot,
    args: root === repoRoot ? [] : ['--output-root', resolve(repoRoot, root)],
  });
  root = outputLayout.paths.outputBaseRoot;
  validateMaterializationRoots(root, repoRoot);
  const candidate = readJson(CANDIDATE_MANIFEST_PATH, root);
  const contractReceipt = readJson(CONTRACT_RECEIPT_PATH, root);
  verifyLocalPerformanceAuthorization({ scope: 'ofstd', candidate, sourceRoot: repoRoot, outputRoot: root });
  if (postCutoverCases) assertPostCutoverCaseContext({ candidate, layout: outputLayout, sourceRoot: repoRoot, outputRoot: root });
  else {
  validateContractTransition({ candidate, receipt: contractReceipt, root, sourceRoot: repoRoot });
  assert.equal(candidate.status, 'contract-green', 'OFSTD_GREEN 必须承接最新 contract-green r2');
  assert.equal(candidate.manifestRevision, 2, 'OFSTD_GREEN 必须承接 manifest r2');
  assert.equal(existsSync(resolve(root, OFSTD_RECEIPT_PATH)), false,
    'canonical OFSTD receipt 已存在，拒绝覆盖');
  }

  const inputDigests = buildOfstdStageInputDigests({ candidate, root: repoRoot });
  const cache = postCutoverCases ? null : readOfstdStageCache({ root });
  const stageEvidence = {};
  const stageDurationsMs = {};
  const stageModes = {};
  const executions = {};
  const caseExecutionEvidence = {};
  const caseIndex = readJson('reports/migrations/v2/case-allocation.json', root);
  const caseRows = caseIndex.parts.flatMap((part) => readFileSync(resolve(root, part.path), 'utf8')
    .split('\n').filter(Boolean).map(JSON.parse));
  const behavior = migrationBehaviorContext({ sourceRoot: repoRoot,
    environment: createOfslOutputLayoutEnvironment(outputLayout) });
  const environment = behavior.environment;
  const definitions = commands.map(([name, script, args]) => ({ name: name === 'bindings' ? 'ofstd-bindings' : `ofstd-${name}`,
    command: process.execPath, args: [resolve(repoRoot, script), ...args, ...runnerLayoutArguments(outputLayout.paths)], cwd: repoRoot }));
  const capture = createCiIdentityCapture({ sourceRoot: repoRoot, profile: 'ofstd-green', stages: definitions,
    environment, layout: outputLayout });
  const startedAt = Date.now();
  for (const [name, script, args, timeout] of commands) {
    const definition = definitions.find((item) => item.name === (name === 'bindings' ? 'ofstd-bindings' : `ofstd-${name}`));
    const current = { ...definition, identity: capture.captureIdentity(definition, 'before') };
    const cached = cachedStageEvidence(cache, name, inputDigests[name], { current, evidenceRoot: root });
    const reuseRecorder = cached ? createCiExecutionRecorder({ sourceRoot: repoRoot, profile: 'ofstd-green',
      requiredStages: [definition.name], environment, ...capture,
      reuseEvidencePath: resolve(root, cache.stages[name].execution.path),
      executionBinding: migrationCaseBinding({ candidate, sourceRoot: repoRoot, outputRoot: root }),
      wrapperBinding: behavior.wrapperBinding,
      evidenceParent: resolve(root, 'temp/ofstd/v2-green'), replayOutput: false }) : null;
    const reuse = reuseRecorder?.verifyStageReuse(definition);
    if (cached && reuse) {
      reuseRecorder.onStageEnd({ name: definition.name, ...reuse });
      const completed = reuseRecorder.finish({ ok: true, elapsedMs: 0 });
      stageEvidence[name] = cached;
      stageDurationsMs[name] = 0;
      stageModes[name] = 'verified-reused';
      executions[name] = { path: normalizePath(relative(root, completed.evidencePath)),
        sha256: createHash('sha256').update(readFileSync(completed.evidencePath)).digest('hex') };
      if (name !== 'bindings') caseExecutionEvidence[definition.name] = {
        reference: { path: normalizePath(relative(repoRoot, completed.evidencePath)), sha256: executions[name].sha256 },
        caseTargetDigests: migrationCaseTargetDigests(caseRows, definition.name), resultDigest: cached.resultDigest };
      console.error(`[OFSTD_GATE] stage=${name} mode=readback durationMs=0`);
      continue;
    }
    console.error(`[OFSTD_GATE] stage=${name} mode=executed status=started`);
    const stageStartedAt = Date.now();
    const recorder = createCiExecutionRecorder({ sourceRoot: repoRoot, profile: 'ofstd-green',
      requiredStages: [definition.name], environment,
      executionBinding: migrationCaseBinding({ candidate, sourceRoot: repoRoot, outputRoot: root }),
      wrapperBinding: behavior.wrapperBinding,
      evidenceParent: resolve(root, 'temp/ofstd/v2-green'), ...capture, replayOutput: false });
    recorder.onStageStart(definition);
    const child = spawnSync(process.execPath, [
      resolve(repoRoot, script),
      ...args,
      ...runnerLayoutArguments(outputLayout.paths),
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      env: environment,
      stdio: recorder.stdio,
    });
    recorder.onStageEnd({ name: definition.name, status: child.status, command: definition.command,
      args: definition.args, elapsedMs: Date.now() - stageStartedAt, timeoutMs: timeout,
      error: child.error?.message ?? null });
    const completed = recorder.finish({ ok: child.status === 0, elapsedMs: Date.now() - stageStartedAt });
    const executionBytes = readFileSync(completed.evidencePath);
    const record = JSON.parse(executionBytes).stages[0];
    child.stdout = readFileSync(resolve(completed.evidenceRoot, record.raw.stdout.path), 'utf8');
    child.stderr = readFileSync(resolve(completed.evidenceRoot, record.raw.stderr.path), 'utf8');
    executions[name] = { path: normalizePath(relative(root, completed.evidencePath)),
      sha256: createHash('sha256').update(executionBytes).digest('hex') };
    if (name !== 'bindings') caseExecutionEvidence[definition.name] = {
      reference: { path: normalizePath(relative(repoRoot, completed.evidencePath)), sha256: executions[name].sha256 },
      caseTargetDigests: migrationCaseTargetDigests(caseRows, definition.name) };
    assert.equal(child.status, 0, formatChildFailure(name, child));
    assert.equal(record.skipped, false, `${name} unified gate 存在 skipped`);
    stageEvidence[name] = parseOfstdStageEvidence(name, child);
    if (name !== 'bindings') caseExecutionEvidence[definition.name].resultDigest = stageEvidence[name].resultDigest;
    stageDurationsMs[name] = Date.now() - stageStartedAt;
    stageModes[name] = 'executed';
    if (!postCutoverCases) writeOfstdStageCache({
      root,
      inputDigests,
      evidenceByStage: collectReusableStageEvidence({ cache, inputDigests, stageEvidence }),
      executionByStage: executions,
    });
    console.error(`[OFSTD_GATE] stage=${name} mode=executed status=green durationMs=${stageDurationsMs[name]}`);
  }

  if (!postCutoverCases) writeOfstdStageCache({ root, inputDigests, evidenceByStage: stageEvidence, executionByStage: executions });
  if (postCutoverCases) {
    const performance = createLocalPerformanceEvidence({ scope: 'ofstd',
      performance: { totalDurationMs: Date.now() - startedAt, stageDurationsMs, stageModes },
      candidate, currentResults: { bindings: stageEvidence.bindings }, sourceRoot: repoRoot, outputRoot: root, caseExecutionEvidence });
    if (!performance.baselineAccepted) assertOfstdUnifiedGateBudget(performance.totalDurationMs);
    assertPostCutoverCaseContext({ candidate, layout: outputLayout, sourceRoot: repoRoot, outputRoot: root });
    const bindingReference = executions.bindings;
    return createPostCutoverCaseResult({ scope: 'ofstd', candidate, layout: outputLayout,
      sourceRoot: repoRoot, outputRoot: root, caseExecutionEvidence,
      additionalEvidence: { performance, bindings: { reference: { path: normalizePath(relative(repoRoot,
        resolve(root, bindingReference.path))), sha256: bindingReference.sha256 }, result: stageEvidence.bindings } } });
  }
  const evidence = {
    schemaVersion: 'ofsl-ofstd-green-evidence-v1',
    migrationRunId: candidate.migrationRunId,
    sourceCoverage: collectSourceCoverage(),
    wave1: stageEvidence.wave1,
    wave2: stageEvidence.wave2,
    aggregate: stageEvidence.aggregate,
    bindings: stageEvidence.bindings,
    caseExecutionEvidence,
  };
  const totalDurationMs = Date.now() - startedAt;
  evidence.performance = createLocalPerformanceEvidence({ scope: 'ofstd',
    performance: { totalDurationMs, stageDurationsMs, stageModes }, candidate,
    currentResults: { bindings: evidence.bindings }, sourceRoot: repoRoot, outputRoot: root, caseExecutionEvidence });
  if (!evidence.performance.baselineAccepted) assertOfstdUnifiedGateBudget(totalDurationMs);
  const receipt = createOfstdReceipt({ candidate, contractReceipt, evidence, root, sourceRoot: repoRoot });
  const transitioned = transitionCandidateToOfstdGreen({ candidate, receipt, root, sourceRoot: repoRoot });
  validateOfstdTransition({ candidate: transitioned, receipt, contractReceipt, root, sourceRoot: repoRoot });
  writeTransition({ receipt, candidate: transitioned, root });
  return {
    status: transitioned.status,
    manifestRevision: transitioned.manifestRevision,
    migrationRunId: transitioned.migrationRunId,
    manifestDigest: transitioned.manifestDigest,
    receiptDigest: receipt.receiptDigest,
    coverageDigest: receipt.coverageDigest,
    performance: evidence.performance,
    evidence: {
      wave1: evidence.wave1,
      wave2: evidence.wave2,
      aggregate: evidence.aggregate,
      bindings: evidence.bindings,
      sourceCoverage: evidence.sourceCoverage,
    },
  };
}

function collectReusableStageEvidence({ cache, inputDigests, stageEvidence }) {
  return Object.fromEntries(OFSTD_STAGES.flatMap((stage) => {
    const evidence = stageEvidence[stage] ?? cachedStageEvidence(cache, stage, inputDigests[stage]);
    return evidence ? [[stage, evidence]] : [];
  }));
}

function collectSourceCoverage() {
  const roots = [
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
    'package.json',
    'packages/ofsl-runtime/src',
    'scripts/cmake',
    'scripts/native',
    'tests/collections',
    'tests/execution',
    'tests/fixtures/ofstd-conformance',
    'tests/framework',
    'tests/memory',
    'tests/migration/v2/ofstdReceiptHandoff.test.mjs',
    'tests/migration/v2/ofstdReceiptModel.mjs',
    'tests/modules/ofstd/vectors',
    'tests/ofstd/v2',
    'tests/ofstd/wasm',
    'tests/synchronization',
    'tests/time',
  ];
  const paths = roots.flatMap((path) => listFiles(path)).sort(compareCodeUnits);
  assert.equal(new Set(paths).size, paths.length, 'OFSTD source coverage path 重复');
  const pathDigestMap = Object.fromEntries(paths.map((path) => [path, digestFile(path)]));
  return {
    pathCount: paths.length,
    digest: sha256OfCanonicalJson(pathDigestMap),
    pathDigestMap,
  };
}

function listFiles(repoPath) {
  const absolute = resolve(repoRoot, repoPath);
  assertContained(absolute);
  assert.equal(existsSync(absolute), true, `OFSTD source coverage 路径缺失：${repoPath}`);
  const stat = lstatSync(absolute);
  assert.equal(stat.isSymbolicLink(), false, `OFSTD source coverage 禁止链接路径：${repoPath}`);
  if (stat.isFile()) return [normalizePath(repoPath)];
  assert.equal(stat.isDirectory(), true, `OFSTD source coverage 路径类型无效：${repoPath}`);
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = normalizePath(`${repoPath}/${entry.name}`);
    if (entry.isSymbolicLink()) assert.fail(`OFSTD source coverage 禁止链接路径：${child}`);
    if (entry.isDirectory()) return listFiles(child);
    if (entry.isFile()) return [child];
    return [];
  });
}

function digestFile(path) {
  const text = readFileSync(resolve(repoRoot, path), 'utf8').replaceAll('\r\n', '\n');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function writeTransition({ receipt, candidate, root = repoRoot }) {
  const receiptPath = resolve(root, OFSTD_RECEIPT_PATH);
  const manifestPath = resolve(root, CANDIDATE_MANIFEST_PATH);
  const pendingReceiptPath = `${receiptPath}.pending`;
  const pendingManifestPath = `${manifestPath}.ofstd-pending`;
  for (const path of [receiptPath, manifestPath, pendingReceiptPath, pendingManifestPath]) assertContained(path, root);
  assert.equal(existsSync(receiptPath), false, 'canonical OFSTD receipt 已存在，拒绝覆盖');
  assert.equal(existsSync(pendingReceiptPath), false, '遗留 OFSTD receipt pending 文件');
  assert.equal(existsSync(pendingManifestPath), false, '遗留 OFSTD manifest pending 文件');
  const receiptText = canonicalText(receipt);
  const candidateText = canonicalText(candidate);
  assert.ok(Buffer.byteLength(receiptText, 'utf8') < 40_000, 'OFSTD receipt 超过40K');
  assert.ok(Buffer.byteLength(candidateText, 'utf8') < 40_000, 'OFSTD candidate manifest 超过40K');
  writeFileSync(pendingReceiptPath, receiptText, 'utf8');
  writeFileSync(pendingManifestPath, candidateText, 'utf8');
  try {
    renameSync(pendingReceiptPath, receiptPath);
    renameSync(pendingManifestPath, manifestPath);
  } catch (error) {
    if (existsSync(pendingReceiptPath)) unlinkSync(pendingReceiptPath);
    if (existsSync(pendingManifestPath)) unlinkSync(pendingManifestPath);
    if (existsSync(receiptPath)) unlinkSync(receiptPath);
    throw error;
  }
}

function readJson(path, root = repoRoot) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function formatChildFailure(name, child) {
  const errorMessage = child.error?.message;
  return `${name} unified gate 失败\nstatus=${child.status}\nstdout:\n${child.stdout ?? ''}\nstderr:\n${child.stderr ?? ''}${
    errorMessage ? `\n${errorMessage}` : ''}`;
}

export function parseOfstdStageEvidence(name, child) {
  try {
    const raw = JSON.parse(child.stdout);
    return name === 'bindings'
      ? normalizeBindingEvidence(raw)
      : normalizeWaveEvidence(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${name} unified gate 收据解析失败\nstatus=${child.status}\nstdout:\n${child.stdout ?? ''}\nstderr:\n${child.stderr ?? ''}\n${message}`,
      { cause: error },
    );
  }
}

function canonicalText(value) {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

function assertContained(path, root = repoRoot) {
  const relation = relative(root, path);
  assert.ok(relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`)),
    `OFSTD path 越界：${path}`);
}

function isMain(moduleUrl) {
  return process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(moduleUrl);
}

function normalizePath(path) {
  return path.replaceAll('\\', '/');
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : (left > right ? 1 : 0);
}
