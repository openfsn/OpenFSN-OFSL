import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
import { ciExecutionReference, createCiExecutionRecorder } from '../../../scripts/ci/ofsl-ci-evidence.mjs';
import { CASE_ALLOCATION_GRAPH } from '../../migration/v2/caseAllocationModel.mjs';
import { assertPostCutoverCaseContext, createPostCutoverCaseResult,
  migrationCaseBinding, recordMigrationOwnerOperation } from '../../migration/v2/migrationCaseEvidence.mjs';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';
import { runTestProcess } from '../../framework/run-test-process.mjs';
import { CANDIDATE_MANIFEST_PATH } from '../../migration/v2/contractReceiptTransition.mjs';
import { CONTRACT_RECEIPT_PATH } from '../../migration/v2/contractReceiptModel.mjs';
import { buildModuleDeletionAllowlist, MODULE_DELETION_ALLOWLIST_PATH } from '../../migration/v2/moduleDeletionAllowlist.mjs';
import {
  createModulesReceipt,
  MODULES_RECEIPT_PATH,
  MODULES_PROFILE_EXPECTATIONS,
  MODULES_AGGREGATE_GROUPS,
  createModulesAggregateResult,
  parseModulesAggregateTap,
  transitionCandidateToModulesGreen,
  validateModulesTransition,
} from '../../migration/v2/modulesReceiptModel.mjs';
import { OFSTD_RECEIPT_PATH } from '../../migration/v2/ofstdReceiptModel.mjs';
import { createLocalPerformanceEvidence, verifyLocalPerformanceAuthorization } from '../../migration/v2/localPerformanceAcceptance.mjs';
import { buildProfileClosureEvidence, validateProfileClosureEvidence } from '../../migration/v2/profileClosure.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const MAX_DURATION_MS = 120_000;
let activeOwnerExecution = null;

if (isMain(import.meta.url)) {
  try {
    const options = parseModulesGreenArgs(process.argv.slice(2));
    validateMaterializationRoots(options.outputRoot, repoRoot);
    const result = options.preparePrecommitRebuild
      ? prepareModulesPrecommitRebuild({ root: options.outputRoot })
      : runModulesGreen({ root: options.outputRoot, outputLayout: options.outputLayout,
        profiles: options.profiles, cases: options.cases, postCutoverCases: options.postCutoverCases });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

export function parseModulesGreenArgs(args) {
  let preparePrecommitRebuild = false;
  let postCutoverCases = false;
  let profiles;
  let cases;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--post-cutover-cases') {
      assert.equal(postCutoverCases, false, '重复指定--post-cutover-cases');
      postCutoverCases = true;
      continue;
    }
    if (argument.startsWith('--profiles=') || argument.startsWith('--cases=')) {
      const values = argument.slice(argument.indexOf('=') + 1).split(',');
      if (argument.startsWith('--profiles=')) {
        assert.equal(profiles, undefined, '--profiles 重复');
        profiles = values;
      } else {
        assert.equal(cases, undefined, '--cases 重复');
        cases = values;
      }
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
  selectModulesCases({ profiles, cases });
  assert.ok(!preparePrecommitRebuild || (!profiles && !cases), '受控重建与 case 选择互斥');
  assert.ok(!postCutoverCases || (!profiles && !cases && !preparePrecommitRebuild), 'post-cutover cases与partial/受控重建互斥');
  return { outputRoot: outputLayout.paths.outputBaseRoot, outputLayout, preparePrecommitRebuild, profiles, cases, postCutoverCases };
}

export function selectModulesCases({ profiles, cases } = {}) {
  assert.ok(!profiles || !cases, 'profile 与 case 选择互斥');
  const available = Object.entries(CASE_ALLOCATION_GRAPH).filter(([, owner]) => owner.receiptScope === 'modules');
  const selected = profiles ? profiles.map((profile) => {
    const match = available.find(([, owner]) => owner.developmentOwnerStage === `modules-${profile}`);
    assert.ok(match && profile !== 'aggregate', `未知 module profile：${profile}`);
    return match[0];
  }) : cases ?? available.map(([id]) => id);
  assert.ok(Array.isArray(selected) && selected.length > 0, 'case 选择不能为空');
  assert.equal(new Set(selected).size, selected.length, 'case 选择重复');
  for (const id of selected) assert.ok(available.some(([candidate]) => candidate === id), `未知 module case：${id}`);
  return [...selected].sort();
}

function prepareModulesPrecommitRebuild({ root = repoRoot } = {}) {
  const candidate = readJson(CANDIDATE_MANIFEST_PATH, root);
  const receipt = readJson(MODULES_RECEIPT_PATH, root);
  const contractReceipt = readJson(CONTRACT_RECEIPT_PATH, root);
  const ofstdReceipt = readJson(OFSTD_RECEIPT_PATH, root);
  validateModulesTransition({
    candidate,
    receipt,
    ofstdReceipt,
    contractReceipt,
    root,
    sourceRoot: repoRoot,
    allowHistoricalEvidence: true,
    allowHistoricalPerformance: true,
  });
  const predecessor = receipt.previousManifestSnapshot;
  assert.equal(predecessor.status, 'ofstd-green', 'modules precommit predecessor 必须为 ofstd-green');
  assert.equal(predecessor.manifestRevision, 3, 'modules precommit predecessor 必须为 r3');
  assert.equal(candidate.sourceCommit, null, 'modules precommit current sourceCommit 必须为 null');
  assert.equal(candidate.candidateId, null, 'modules precommit current candidateId 必须为 null');

  const manifestPath = resolve(root, CANDIDATE_MANIFEST_PATH);
  const receiptPath = resolve(root, MODULES_RECEIPT_PATH);
  const allowlistPath = resolve(root, MODULE_DELETION_ALLOWLIST_PATH);
  const pendingManifestPath = `${manifestPath}.modules-precommit-rebuild`;
  const parkedReceiptPath = `${receiptPath}.precommit-rebuild`;
  const parkedAllowlistPath = `${allowlistPath}.precommit-rebuild`;
  for (const path of [manifestPath, receiptPath, allowlistPath, pendingManifestPath, parkedReceiptPath, parkedAllowlistPath]) {
    assertContained(path, root);
  }
  assert.equal(existsSync(pendingManifestPath), false, '遗留 modules precommit manifest 文件');
  assert.equal(existsSync(parkedReceiptPath), false, '遗留 modules precommit receipt 文件');
  assert.equal(existsSync(parkedAllowlistPath), false, '遗留 modules precommit allowlist 文件');
  writeFileSync(pendingManifestPath, canonical(predecessor), 'utf8');
  try {
    renameSync(receiptPath, parkedReceiptPath);
    renameSync(allowlistPath, parkedAllowlistPath);
    renameSync(pendingManifestPath, manifestPath);
    unlinkSync(parkedReceiptPath);
    unlinkSync(parkedAllowlistPath);
  } catch (error) {
    if (existsSync(pendingManifestPath)) unlinkSync(pendingManifestPath);
    if (!existsSync(receiptPath) && existsSync(parkedReceiptPath)) renameSync(parkedReceiptPath, receiptPath);
    if (!existsSync(allowlistPath) && existsSync(parkedAllowlistPath)) renameSync(parkedAllowlistPath, allowlistPath);
    throw error;
  }
  return {
    status: predecessor.status,
    manifestRevision: predecessor.manifestRevision,
    restoredManifestDigest: predecessor.manifestDigest,
    replacedReceiptDigest: receipt.receiptDigest,
  };
}

export function runModulesGreen({ root = repoRoot, outputLayout: suppliedLayout = null, profiles: selectedProfiles, cases,
  postCutoverCases = false } = {}) {
  const outputLayout = resolveRunnerLayout({
    sourceRoot: repoRoot,
    args: suppliedLayout ? runnerLayoutArguments(suppliedLayout.paths)
      : root === repoRoot ? [] : ['--output-root', resolve(repoRoot, root)],
  });
  root = outputLayout.paths.outputBaseRoot;
  validateMaterializationRoots(root, repoRoot);
  const selected = selectModulesCases({ profiles: selectedProfiles, cases });
  if (selectedProfiles || cases) {
    const results = selected.map((caseId) => {
      const owner = CASE_ALLOCATION_GRAPH[caseId];
      const profile = owner.developmentOwnerStage.slice('modules-'.length);
      return { caseId, state: 'passed', evidence: profile === 'aggregate' ? runModulesAggregate(outputLayout)
        : runMatrix(profile, undefined, undefined, undefined, outputLayout) };
    });
    return { status: 'modules-partial', receiptWritten: false, cases: results };
  }
  const candidate = readJson(CANDIDATE_MANIFEST_PATH, root);
  const contractReceipt = readJson(CONTRACT_RECEIPT_PATH, root);
  const ofstdReceipt = readJson(OFSTD_RECEIPT_PATH, root);
  verifyLocalPerformanceAuthorization({ scope: 'modules', candidate, sourceRoot: repoRoot, outputRoot: root });
  if (postCutoverCases) assertPostCutoverCaseContext({ candidate, layout: outputLayout, sourceRoot: repoRoot, outputRoot: root });
  else {
  assert.equal(candidate.status, 'ofstd-green', 'MODULES_GREEN 必须承接当前 OFSTD r3');
  assert.equal(candidate.manifestRevision, 3, 'MODULES_GREEN predecessor 必须为 r3');
  assert.equal(existsSync(resolve(root, MODULES_RECEIPT_PATH)), false, 'canonical modules receipt 已存在，拒绝覆盖');
  }

  const startedAt = Date.now();
  const caseIndexPath = 'reports/migrations/v2/case-allocation.json';
  const caseIndex = readJson(caseIndexPath, root);
  const caseRows = caseIndex.parts.flatMap((part) => readFileSync(resolve(root, part.path), 'utf8')
    .split('\n').filter(Boolean).map(JSON.parse));
  const knownInputPaths = [caseIndexPath, ...caseIndex.parts.map((part) => part.path)]
    .map((path) => relative(repoRoot, resolve(root, path)).replaceAll('\\', '/'));
  const caseExecutionEvidence = {};
  const runOwner = (owner, operation) => {
    activeOwnerExecution = { references: [], binding: migrationCaseBinding({ candidate, sourceRoot: repoRoot, outputRoot: root }) };
    try {
      const recorded = recordMigrationOwnerOperation({ owner, candidate, caseRows,
      sourceRoot: repoRoot, outputRoot: root, layout: outputLayout,
      environment: createOfslOutputLayoutEnvironment(outputLayout), knownInputPaths,
      stage: { name: owner, command: process.execPath,
        args: [resolve(repoRoot, 'tests/modules/v2/run-modules-green.mjs'), ...runnerLayoutArguments(outputLayout.paths)],
        cwd: repoRoot }, operation, nestedExecutionReferences: () => activeOwnerExecution.references });
      caseExecutionEvidence[owner] = recorded.evidence;
      return recorded.result;
    } finally { activeOwnerExecution = null; }
  };
  const profileResults = ['crypto', 'filesystem', 'logger'].map((profile) => runOwner(`modules-${profile}`, () => ({
    ...runMatrix(profile, undefined, undefined, undefined, outputLayout), skippedVectorCount: 0,
  })));
  const aggregateBody = runOwner('modules-aggregate', () => runModulesAggregate(outputLayout));
  const profiles = profileResults.map((profile) => {
    const body = { profile: profile.profile, activeMethodCount: profile.activeMethodCount,
      nativeVectorCount: profile.nativeVectorCount, wasmVectorCount: profile.wasmVectorCount, skippedVectorCount: 0 };
    return { ...body, resultDigest: sha256OfCanonicalJson(body) };
  });
  if (postCutoverCases) {
    const performance = createLocalPerformanceEvidence({ scope: 'modules',
      performance: { totalDurationMs: Date.now() - startedAt, budgetMs: MAX_DURATION_MS }, candidate,
      currentResults: { profiles }, sourceRoot: repoRoot, outputRoot: root, caseExecutionEvidence });
    if (!performance.baselineAccepted) assert.ok(performance.totalDurationMs <= MAX_DURATION_MS,
      `post-cutover MODULES cases超出${MAX_DURATION_MS}ms预算`);
    assertPostCutoverCaseContext({ candidate, layout: outputLayout, sourceRoot: repoRoot, outputRoot: root });
    return createPostCutoverCaseResult({ scope: 'modules', candidate, layout: outputLayout,
      sourceRoot: repoRoot, outputRoot: root, caseExecutionEvidence, additionalEvidence: { performance } });
  }
  const profileClosure = buildProfileClosureEvidence();
  validateProfileClosureEvidence(profileClosure);
  const deletionAllowlist = buildModuleDeletionAllowlist({ root });
  const evidence = {
    schemaVersion: 'ofsl-modules-green-evidence-v1',
    migrationRunId: candidate.migrationRunId,
    profiles,
    aggregate: { ...aggregateBody, resultDigest: sha256OfCanonicalJson(aggregateBody) },
    sourceCoverage: collectSourceCoverage(),
    profileClosure,
    deletionAllowlistDigest: deletionAllowlist.allowlistDigest,
    deletionAllowlistEntryCount: deletionAllowlist.summary.declarationCount,
    caseExecutionEvidence,
  };
  const totalDurationMs = Date.now() - startedAt;
  evidence.performance = createLocalPerformanceEvidence({ scope: 'modules',
    performance: { totalDurationMs, budgetMs: MAX_DURATION_MS }, candidate,
    currentResults: { profiles }, sourceRoot: repoRoot, outputRoot: root, caseExecutionEvidence });
  if (!evidence.performance.baselineAccepted) assert.ok(totalDurationMs <= MAX_DURATION_MS,
    `MODULES_GREEN 门禁超出 ${MAX_DURATION_MS}ms 预算：${totalDurationMs}ms`);
  const receipt = createModulesReceipt({
    candidate,
    ofstdReceipt,
    contractReceipt,
    evidence,
    deletionAllowlist,
    root,
    sourceRoot: repoRoot,
  });
  const transitioned = transitionCandidateToModulesGreen({ candidate, receipt, root, sourceRoot: repoRoot });
  validateModulesTransition({ candidate: transitioned, receipt, ofstdReceipt, contractReceipt, root, sourceRoot: repoRoot });
  writeTransition({ deletionAllowlist, receipt, candidate: transitioned, root });
  return {
    status: transitioned.status,
    manifestRevision: transitioned.manifestRevision,
    migrationRunId: transitioned.migrationRunId,
    manifestDigest: transitioned.manifestDigest,
    receiptDigest: receipt.receiptDigest,
    coverageDigest: receipt.coverageDigest,
    performance: evidence.performance,
    evidence: { profiles, aggregate: evidence.aggregate, profileClosureDigest: profileClosure.closureDigest },
  };
}

export function runModulesAggregate(outputLayout, executeTap = runTap) {
  return createModulesAggregateResult(Object.fromEntries(MODULES_AGGREGATE_GROUPS.map(({ label, args }) =>
    [label, executeTap(label, [...args], outputLayout)])));
}

export function runMatrix(
  profile,
  nativeVectorCount = MODULES_PROFILE_EXPECTATIONS[profile].nativeVectorCount,
  wasmVectorCount = MODULES_PROFILE_EXPECTATIONS[profile].wasmVectorCount,
  execute = runNode,
  outputLayout = null,
) {
  const result = execute([
    `tests/framework/matrix-runner.mjs`, profile,
    ...(outputLayout ? runnerLayoutArguments(outputLayout.paths) : []),
  ], `${profile} matrix`, 60_000, outputLayout);
  const names = [...result.stdout.matchAll(/^ok \d+ - (.+)$/gm)].map((match) => match[1]);
  const actualWasm = names.filter((name) => name.endsWith('/wasm')).length;
  const actualNative = names.filter((name) => name.endsWith('/cpp')).length;
  assert.equal(actualNative, nativeVectorCount, `${profile} Native vector count 漂移`);
  assert.equal(actualWasm, wasmVectorCount, `${profile} WASM vector count 漂移`);
  assert.match(result.stdout, /# fail 0(?:\r?\n|$)/, `${profile} matrix 存在失败`);
  assert.doesNotMatch(result.stdout, /(?:^\s*#\s*skipped\s+[1-9]\d*|^.*#\s*SKIP\b)/mu, `${profile} matrix 存在 skipped`);
  if (profile === 'crypto') {
    for (const lane of ['native', 'wasm']) {
      runTap(`crypto ${lane} acceptance`, [
        `tests/crypto/check-crypto-${lane}.mjs`, '--run-only',
        ...(outputLayout ? runnerLayoutArguments(outputLayout.paths) : []),
      ], outputLayout, execute);
    }
  }
  return {
    profile,
    activeMethodCount: MODULES_PROFILE_EXPECTATIONS[profile].activeMethodCount,
    nativeVectorCount,
    wasmVectorCount,
  };
}

export function runTap(label, args, outputLayout = null, execute = runNode) {
  const result = execute(args, label, 60_000, outputLayout);
  return parseModulesAggregateTap(result.stdout);
}

function runNode(args, label, timeout, outputLayout = null) {
  const environment = outputLayout ? createOfslOutputLayoutEnvironment(outputLayout) : process.env;
  const stage = { name: label.endsWith(' matrix') ? `modules-${label.slice(0, -' matrix'.length)}` : `modules-${label}`,
    command: process.execPath, args, cwd: repoRoot };
  const capture = createCiIdentityCapture({ sourceRoot: repoRoot, profile: 'modules-green', stages: [stage],
    environment, layout: outputLayout });
  const recorder = createCiExecutionRecorder({ sourceRoot: repoRoot, profile: 'modules-green', requiredStages: [stage.name],
    environment, evidenceParent: resolve(outputLayout?.paths?.outputBaseRoot ?? repoRoot, 'temp/modules/v2-green'),
    executionBinding: activeOwnerExecution?.binding ?? null,
    ...capture, captureCases: () => [], replayOutput: false });
  recorder.onStageStart(stage);
  const startedAt = Date.now();
  const child = runTestProcess(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: environment,
    stdio: recorder.stdio,
  });
  recorder.onStageEnd({ name: stage.name, status: child.status, command: stage.command, args,
    elapsedMs: Date.now() - startedAt, timeoutMs: timeout, error: child.error?.message ?? null });
  const completed = recorder.finish({ ok: child.status === 0, elapsedMs: Date.now() - startedAt });
  activeOwnerExecution?.references.push(ciExecutionReference({ sourceRoot: repoRoot, evidencePath: completed.evidencePath }));
  const record = JSON.parse(readFileSync(completed.evidencePath, 'utf8')).stages[0];
  child.stdout = readFileSync(resolve(completed.evidenceRoot, record.raw.stdout.path), 'utf8');
  child.stderr = readFileSync(resolve(completed.evidenceRoot, record.raw.stderr.path), 'utf8');
  assert.equal(child.status, 0,
    `${label} 失败\nstatus=${child.status}\n${[child.stdout, child.stderr, child.error?.message].filter(Boolean).join('\n')}`);
  return child;
}

function collectSourceCoverage() {
  const roots = [
    'cpp/core/crypto',
    'cpp/core/filesystem',
    'cpp/core/logger',
    'ofsl/registry/modules.json',
    'scripts/build/build-all.mjs',
    'scripts/release/module-profiles.mjs',
    'tests/crypto/cryptoV2CoreBinding.test.mjs',
    'tests/crypto/check-crypto-native.mjs',
    'tests/crypto/check-crypto-wasm.mjs',
    'tests/crypto/nativeRunnerSupport.mjs',
    'tests/crypto/native',
    'tests/filesystem/filesystemV2CoreBinding.test.mjs',
    'tests/framework/adapters/wasm-owner-dispatch.test.mjs',
    'tests/framework/adapters/wasm.mjs',
    'tests/generator/v2CppCanonicalTypedAdapter.test.mjs',
    'tests/generator/v2TsNamedTypeMethodBody.test.mjs',
    'tests/logger',
    'tests/migration/v2/moduleDeletionAllowlist.mjs',
    'tests/migration/v2/modulesReceiptHandoff.test.mjs',
    'tests/migration/v2/modulesReceiptModel.mjs',
    'tests/migration/v2/profileClosure.mjs',
    'tests/modules/v2',
    'tests/modules/crypto',
    'tests/modules/filesystem',
    'tests/modules/logger',
    'tests/release/buildAllFoundationStages.test.mjs',
  ];
  const paths = roots.flatMap(listFiles).sort(compare);
  assert.equal(new Set(paths).size, paths.length, 'modules source coverage path 重复');
  const digestMap = Object.fromEntries(paths.map((path) => [path, digestFile(path)]));
  return { pathCount: paths.length, digest: sha256OfCanonicalJson(digestMap) };
}

function listFiles(repoPath) {
  const absolute = resolve(repoRoot, repoPath);
  assertContained(absolute);
  assert.equal(existsSync(absolute), true, `modules source coverage 路径缺失：${repoPath}`);
  const stat = lstatSync(absolute);
  assert.equal(stat.isSymbolicLink(), false, `modules source coverage 禁止链接：${repoPath}`);
  if (stat.isFile()) return [normalize(repoPath)];
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = normalize(`${repoPath}/${entry.name}`);
    if (entry.isSymbolicLink()) assert.fail(`modules source coverage 禁止链接：${child}`);
    if (entry.isDirectory()) return listFiles(child);
    return entry.isFile() ? [child] : [];
  });
}

function digestFile(path) {
  return createHash('sha256').update(readFileSync(resolve(repoRoot, path), 'utf8').replaceAll('\r\n', '\n')).digest('hex');
}

function writeTransition({ deletionAllowlist, receipt, candidate, root = repoRoot }) {
  const writes = [
    [MODULE_DELETION_ALLOWLIST_PATH, deletionAllowlist],
    [MODULES_RECEIPT_PATH, receipt],
    [CANDIDATE_MANIFEST_PATH, candidate],
  ].map(([path, value]) => ({ path: resolve(root, path), pending: resolve(root, `${path}.pending`), text: canonical(value) }));
  for (const item of writes) {
    assertContained(item.path, root);
    assertContained(item.pending, root);
    assert.equal(existsSync(item.pending), false, `遗留 pending 文件：${relative(root, item.pending)}`);
    if (item.path.endsWith('modules-receipt.json') || item.path.endsWith('modules-deletion-allowlist.json')) {
      assert.equal(existsSync(item.path), false, `canonical 文件已存在：${relative(root, item.path)}`);
    }
    mkdirSync(dirname(item.path), { recursive: true });
    writeFileSync(item.pending, item.text, 'utf8');
  }
  try {
    for (const item of writes) renameSync(item.pending, item.path);
  } catch (error) {
    for (const item of writes) if (existsSync(item.pending)) unlinkSync(item.pending);
    throw error;
  }
}

function readJson(path, root = repoRoot) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function canonical(value) {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

function assertContained(path, root = repoRoot) {
  const relation = relative(root, path);
  assert.ok(relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`)), `modules path 越界：${path}`);
}

function isMain(moduleUrl) {
  return process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(moduleUrl);
}

function normalize(path) {
  return path.replaceAll('\\', '/');
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
