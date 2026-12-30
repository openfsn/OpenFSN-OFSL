// 历史权威仅在 failed parent 原来源与原始 CI 已绑定后，供同步回执链只读消费。
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { runReleaseProcess } from '../../../scripts/release/lib/release-utils.mjs';
import { repoRoot } from './inventoryModel.mjs';

let activeAuthority = null;

export function historicalContractAuthorityAtRoot(sourceRoot) {
  assert.ok(activeAuthority && resolve(sourceRoot) === activeAuthority.sourceRoot,
    '历史合同权威必须先绑定 failed parent Source 和原始 CI，禁止跨 Source 混用');
  return activeAuthority;
}

export function withHistoricalContractAuthority({ sourceRoot, sourceCommit, outputRoot, reference, candidateId }, operation) {
  sourceRoot = resolve(sourceRoot);
  const git = (root, args) => {
    const result = runReleaseProcess('git', ['-C', root, ...args], { windowsHide: true });
    assert.equal(result.status, 0, `历史 Source Git 身份或工作副本漂移：${result.stderr}`);
    return result.stdout.trim();
  };
  const commonDirectory = git(repoRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const repositoryRoot = resolve(dirname(commonDirectory));
  const path = relative(resolve(repositoryRoot, 'temp'), sourceRoot);
  assert.ok(path && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`), '历史 Source 必须位于本仓普通 temp');
  let current = sourceRoot;
  while (current !== repositoryRoot) {
    assert.equal(lstatSync(current).isSymbolicLink(), false, '历史 Source 不得经过 Junction');
    current = resolve(current, '..');
  }
  assert.equal(git(sourceRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
    commonDirectory, '历史 Source 不属于当前仓库');
  assert.equal(git(sourceRoot, ['rev-parse', 'HEAD']), sourceCommit, '历史 Source HEAD 漂移');
  git(sourceRoot, ['diff', '--exit-code', 'HEAD', '--']);
  const script = `
    import assert from 'node:assert/strict';
    import { resolve, relative } from 'node:path';
    import { pathToFileURL } from 'node:url';
    import { readFileSync } from 'node:fs';
    const input = JSON.parse(process.argv[1]);
    const load = (path) => import(pathToFileURL(resolve(input.sourceRoot, path)));
    const target = await load('tests/migration/v2/sourceTargetExpectation.mjs');
    const evidence = await load('tests/migration/v2/contractReceiptEvidence.mjs');
    const ci = await load('scripts/ci/ofsl-ci.mjs');
    const layoutOwner = await load('scripts/lib/ofsl-output-layout.mjs');
    const build = await load('scripts/build/build-all.mjs');
    const release = await load('scripts/release/lib/release-binding.mjs');
    const parent = JSON.parse(readFileSync(resolve(input.outputRoot, 'reports/migrations/v2/candidate-manifest.json'), 'utf8'));
    const report = JSON.parse(readFileSync(resolve(input.outputRoot, 'reports/build/build-all-' + parent.releaseVersion + '.json'), 'utf8'));
    assert.equal(parent.sourceCommit, input.sourceCommit, '历史 parent Source commit 漂移');
    assert.equal(parent.candidateId, input.candidateId, '历史 parent candidateId 漂移');
    const releaseBinding = release.releaseBindingAtRoot(parent.releaseVersion, { rootDir: input.sourceRoot, commit: input.sourceCommit });
    assert.ok(releaseBinding, '历史 parent 缺少正式 Source declaration');
    assert.deepEqual(report.releaseBinding, releaseBinding, '历史 parent 正式 releaseBinding 漂移');
    assert.equal(releaseBinding.sourceTree, parent.sourceTreeDigest, '历史 parent Source tree 漂移');
    const buildStageNames = build.buildCandidateStagePlan({ version: parent.releaseVersion,
      candidateManifest: parent, outputRoot: input.outputRoot }).stages.map(({ name }) => name);
    const layout = layoutOwner.resolveOfslOutputLayoutBinding({ sourceRoot: input.sourceRoot, environment: {},
      args: ['--output-root', input.outputRoot, '--mode', 'release', '--candidate-id', input.candidateId] });
    const coverage = ci.verifyOfslCiExecution({ sourceRoot: input.sourceRoot, profile: 'full', reference: input.reference,
      layout, evidenceBoundaryRoot: input.sourceRoot, archiveRelocation: { rootDir: input.sourceRoot,
        sourceCommit: input.sourceCommit, sourceOutputRoot: relative(input.sourceRoot, input.outputRoot).replaceAll('\\\\', '/') } });
    assert.equal(coverage.executionComplete, true, '历史父 CI 原始闭包未完整通过');
    assert.deepEqual(coverage.verifiedReusedStages, [], '历史父 CI 不得复用其他运行');
    assert.deepEqual(coverage.requiredStages.slice(0, ci.OFSL_FAST_STAGE_NAMES.length), ci.OFSL_FAST_STAGE_NAMES,
      '历史父 CI fast stage 集合漂移');
    const testEvidence = evidence.readCanonicalContractTestEvidence();
    evidence.validateCanonicalContractTestEvidence(testEvidence);
    console.log(JSON.stringify({ sourceRoot: input.sourceRoot, expectation: target.buildSourceTargetExpectation(),
      testEvidence, fastStageNames: ci.OFSL_FAST_STAGE_NAMES, buildStageNames, ciCoverage: coverage }));
  `;
  const result = runReleaseProcess(process.execPath, ['--input-type=module', '-e', script,
    JSON.stringify({ sourceRoot, sourceCommit, outputRoot, reference, candidateId })],
  { cwd: sourceRoot, windowsHide: true, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, `历史父 Source 原 owner 校验失败：${result.stderr || result.error?.message}`);
  const authority = freezeTree(JSON.parse(result.stdout));
  const previous = activeAuthority;
  activeAuthority = authority;
  try { return operation(authority); } finally { activeAuthority = previous; }
}

export function validateHistoricalFastStageCoverage(execution, fastStageNames) {
  assert.deepEqual(execution.requiredStages?.slice(0, fastStageNames.length), fastStageNames,
    '历史父 CI required fast stage 集合漂移');
  assert.deepEqual(execution.stages?.slice(0, fastStageNames.length).map(({ name }) => name), fastStageNames,
    '历史父 CI executed fast stage 集合漂移');
}

function freezeTree(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freezeTree(item);
    Object.freeze(value);
  }
  return value;
}
